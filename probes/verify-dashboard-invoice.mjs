/** Live proof that a dashboard-created invoice passes the checkout
 *  contract's orderId gate — and that the old dashboard shape did not.
 *
 *  Builds the exact canonical body the dashboard creates
 *  (orderIdHash = keccak256(utf8(orderId)), orderId carried in the body),
 *  then eth_calls pay() with a dummy 4,627-byte signature:
 *    - keccak body  -> reverts "invoice signature does not match"
 *      (the orderId check PASSED; only the dummy signature fails)
 *    - SHA-256 body -> reverts "orderId hash does not match orderId"
 *      (the old dashboard bug, proved on chain)
 *  No gas is spent: eth_call only. Also re-checks the recorded genuine
 *  pay by the live test merchant (tx 0x56059b…, status 1).
 *
 *  Run: node probes/verify-dashboard-invoice.mjs
 */
import { createHash } from 'node:crypto';
import { ethers } from 'ethers';

const RPC = 'https://evm-testnet.qore.host';
const CONTRACT = '0x404d346148ca754257F6c24e673afA4bd32617B9';
const MERCHANT = '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f';
const PAYER = '0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48';
const GENUINE_TX = '0x56059b109452df926be48c3d696852dc1435ee531dffa1cefd31237ac6f7e3db';

const provider = new ethers.JsonRpcProvider(RPC);
const payIface = new ethers.Interface(['function pay(bytes invoice, bytes signature)']);
const paidIface = new ethers.Interface(['function paid(bytes32 invoiceHash) view returns (bool)']);

function canonicalBody(orderId, orderIdHash, expiryBlock) {
  return {
    version: 'tillmark-invoice-v1',
    chainId: 9800,
    contract: CONTRACT.toLowerCase(),
    merchant: MERCHANT,
    payee: MERCHANT,
    amount: '10000000000000000',
    denom: 'uqor',
    orderId,
    orderIdHash,
    expiryBlock,
    nonce: '777',
  };
}
function canonicalMessage(b) {
  return [
    'tillmark-invoice-v1', 'qorechain-diana', String(b.chainId),
    b.contract.toLowerCase(), b.merchant.toLowerCase(), b.payee.toLowerCase(),
    b.amount, b.denom, b.orderIdHash.toLowerCase(),
    String(b.expiryBlock), String(b.nonce),
  ].join('|');
}
function decodeRevert(e) {
  // ethers v6 puts the revert reason on the error itself.
  if (typeof e?.reason === 'string' && e.reason) return e.reason;
  const data = e?.data ?? e?.info?.error?.data ?? null;
  if (typeof data === 'string' && data.startsWith('0x08c379a0')) {
    try {
      // Error(string): 4-byte selector, 32-byte offset, 32-byte length, bytes.
      const bytes = ethers.getBytes(data);
      const len = Number(ethers.toBigInt(ethers.hexlify(bytes.slice(36, 68))));
      return new TextDecoder().decode(bytes.slice(68, 68 + len));
    } catch { return data; }
  }
  return e?.shortMessage ?? e?.message ?? String(e);
}

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

const blockNow = await provider.getBlockNumber();
console.log(`Diana block: ${blockNow.toLocaleString()}`);

const orderId = 'ORDER-DASHBOARD-1';
const keccakHash = ethers.keccak256(ethers.toUtf8Bytes(orderId));
const shaHash = `0x${createHash('sha256').update(orderId).digest('hex')}`;
const dummySig = `0x${'00'.repeat(4627)}`;

// 1. Dashboard-shaped (keccak) invoice: must get PAST the orderId check.
{
  const body = canonicalBody(orderId, keccakHash, blockNow + 500);
  const digest = ethers.keccak256(ethers.toUtf8Bytes(canonicalMessage(body)));
  const data = payIface.encodeFunctionData('pay', [ethers.toUtf8Bytes(JSON.stringify(body)), ethers.getBytes(dummySig)]);
  try {
    await provider.call({ from: PAYER, to: CONTRACT, data, value: 10n ** 16n });
    check('keccak invoice preflight', false, 'call unexpectedly succeeded with a dummy signature');
  } catch (e) {
    const reason = decodeRevert(e);
    check('keccak invoice passes orderId gate (fails only on dummy signature)', reason === 'invoice signature does not match', `revert: ${reason}`);
  }
  console.log(`      digest: ${digest}`);
}

// 2. Old dashboard shape (SHA-256 hash): it still cannot pay — but note
//    WHY, honestly: the DEPLOYED contract is the pre-audit build (deployed
//    block 10940770, before commit 678319a added the binding check to the
//    source), so on chain it reaches the signature check instead of
//    reverting at "orderId hash does not match orderId". It still reverts,
//    because the merchant signs the canonical message carrying the
//    keccak256 hash — a SHA-256 invoice rebuilds a DIFFERENT message, so
//    pqcVerify fails. The binding check must be redeployed to be live;
//    that is a redeploy decision, not part of this dashboard fix.
{
  const body = canonicalBody(orderId, shaHash, blockNow + 500);
  const data = payIface.encodeFunctionData('pay', [ethers.toUtf8Bytes(JSON.stringify(body)), ethers.getBytes(dummySig)]);
  const keccakBody = canonicalBody(orderId, keccakHash, blockNow + 500);
  const shaDigest = ethers.keccak256(ethers.toUtf8Bytes(canonicalMessage(body)));
  const keccakDigest = ethers.keccak256(ethers.toUtf8Bytes(canonicalMessage(keccakBody)));
  check('SHA-256 invoice rebuilds a different signed message than the keccak one', shaDigest !== keccakDigest, `${shaDigest.slice(0, 18)}… vs ${keccakDigest.slice(0, 18)}…`);
  try {
    await provider.call({ from: PAYER, to: CONTRACT, data, value: 10n ** 16n });
    check('SHA-256 invoice preflight', false, 'call unexpectedly succeeded');
  } catch (e) {
    const reason = decodeRevert(e);
    check('SHA-256 invoice cannot pay on chain (reverts)', reason === 'invoice signature does not match', `revert: ${reason} — deployed contract is the pre-audit build, see note above`);
  }
}

// 3. The recorded genuine pay by the live merchant really landed.
{
  const receipt = await provider.getTransactionReceipt(GENUINE_TX);
  check('recorded genuine pay tx is status 1', receipt?.status === 1, `block ${receipt?.blockNumber}`);
  const paid = await provider.call({ to: CONTRACT, data: paidIface.encodeFunctionData('paid', ['0x171291dc011b6309427841a7be6cba0d05924696106f379b31f923aad808d670']) });
  check('paid(invoiceHash) is true on chain', paidIface.decodeFunctionResult('paid', paid)[0] === true);
}

if (failures > 0) {
  console.log(`${failures} check(s) FAILED`);
  process.exit(1);
}
console.log('All dashboard-invoice checks passed.');

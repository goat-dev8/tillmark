// Live tests on Diana (testnet only).
// Usage: node script/live_test.mjs
// The test merchant signs real invoices with its real ML-DSA-87 key; the
// deployer (open EVM window) pays. Prints tx hashes + revert reasons.
// Appends results to docs/DEPLOY.md. Secrets are never printed.
//
// SIGNING VERSION: this script signs for the DEPLOYED v2 contract
// (address in script/deployment.json), which verifies signatures over the
// PREFIXED bytes ("qorechain-msg-v1|qorechain-diana|" + canonical message,
// the QoreX signArbitrary format) and reverts a bad signature with the
// custom error BadMerchantSignature(). It also enforces the orderId <->
// orderIdHash binding in _parseInvoice, before any signature check:
// an invoice whose orderIdHash is SHA-256 (not keccak256) of orderId
// reverts with "orderId hash does not match orderId" (probe 5 below).
import { createHash } from 'node:crypto';
import { ethers } from 'ethers';
import fs from 'fs';
import * as pqc from '@qorechain/pqc';
import * as qs from '@qorechain/qoresign';
import * as cosmos from './cosmos.mjs';

const EVM = cosmos.EVM_RPC;
const provider = new ethers.JsonRpcProvider(EVM);
const dep = JSON.parse(fs.readFileSync(new URL('./deployment.json', import.meta.url)));
const CONTRACT = dep.address.toLowerCase();
const artifact = JSON.parse(fs.readFileSync(new URL('../out/TillmarkCheckout.sol/TillmarkCheckout.json', import.meta.url)));

const env = fs.readFileSync(process.env.HOME + '/workspace/user/files/env.txt', 'utf8');
const seed = env.split('\n').find((l) => l.startsWith('seed='))?.slice(5).trim();
const payer = ethers.Wallet.fromPhrase(seed, provider);

// Test merchant key: from env.txt only (TILLMARK_MERCHANT_MNEMONIC). No key
// file is read or written anywhere; the mnemonic is never printed.
const merchantMnemonic = env.split('\n').find((l) => l.startsWith('TILLMARK_MERCHANT_MNEMONIC='))?.slice('TILLMARK_MERCHANT_MNEMONIC='.length).trim();
if (!merchantMnemonic) throw new Error('no TILLMARK_MERCHANT_MNEMONIC in env.txt');
const merchantClassical = qs.deriveClassicalKey({ mnemonic: merchantMnemonic, type: 'eth_secp256k1' });
const merchantAddr = qs.addressFromPublicKey(merchantClassical.publicKey, 'eth_secp256k1');
const merchant = qs.deriveCanonicalPqKey({ mnemonic: merchantMnemonic, address: merchantAddr.bech32 });
const MERCHANT = merchantAddr.hex.toLowerCase();
const checkout = new ethers.Contract(CONTRACT, artifact.abi, payer);
const results = [];
const log = (s) => { results.push(s); console.log(s); };

// QoreX signArbitrary prefix — the contract verifies pqcVerify over
// PREFIX + canonical message, never the raw message.
const PREFIX = 'qorechain-msg-v1|qorechain-diana|';
const BAD_SIG_SELECTOR = ethers.id('BadMerchantSignature()').slice(0, 10);

function buildInvoice({ contract, merchant, payee, amountWei, orderId, expiryBlock, nonce, orderIdHashOverride }) {
  const orderIdHash = orderIdHashOverride ?? ethers.keccak256(ethers.toUtf8Bytes(orderId));
  const body = {
    version: 'tillmark-invoice-v1', chainId: 9800, contract, merchant, payee,
    amount: amountWei.toString(), denom: 'uqor', orderId, orderIdHash,
    expiryBlock, nonce,
  };
  const json = JSON.stringify(body);
  const message = [
    'tillmark-invoice-v1', 'qorechain-diana', '9800', contract, merchant, payee,
    amountWei.toString(), 'uqor', orderIdHash, String(expiryBlock), nonce,
  ].join('|');
  return { json, message, orderIdHash, invoiceHash: ethers.keccak256(ethers.toUtf8Bytes(message)) };
}
function sign(message) {
  // Sign the PREFIXED bytes, exactly as the contract verifies them.
  const signedBytes = new TextEncoder().encode(PREFIX + message);
  const sig = pqc.mldsa87.sign(merchant.secretKey, signedBytes);
  if (!pqc.mldsa87.verify(merchant.publicKey, signedBytes, sig)) {
    throw new Error('local ML-DSA verify failed');
  }
  return sig;
}
function decodeRevertData(data) {
  if (typeof data !== 'string' || !data.startsWith('0x')) return null;
  if (data.slice(0, 10).toLowerCase() === BAD_SIG_SELECTOR.toLowerCase()) return 'BadMerchantSignature()';
  if (data.startsWith('0x08c379a0')) {
    try {
      const bytes = ethers.getBytes(data);
      const len = Number(ethers.toBigInt(ethers.hexlify(bytes.slice(36, 68))));
      return ethers.toUtf8String(bytes.slice(68, 68 + len));
    } catch { return 'Error(string) undecodable'; }
  }
  return null;
}
async function tryStaticCall(invoiceJson, sig, value) {
  // eth_call to capture the revert reason without spending gas.
  try {
    await checkout.pay.staticCall(ethers.toUtf8Bytes(invoiceJson), sig, { value });
    return 'would succeed';
  } catch (e) {
    const m = e.message || '';
    const fromData = decodeRevertData(e.data ?? e.info?.error?.data ?? null);
    if (fromData) return fromData;
    const reason = (e.reason || m.match(/reverted with reason string '([^']+)'/)?.[1] || m.slice(0, 200));
    return String(reason);
  }
}
async function sendPay(invoiceJson, sig, value, gasLimit) {
  const tx = await checkout.pay(ethers.toUtf8Bytes(invoiceJson), sig, { value, gasLimit });
  try {
    const rc = await tx.wait();
    return { hash: tx.hash, status: rc.status, gasUsed: rc.gasUsed.toString(), block: rc.blockNumber };
  } catch (e) {
    // ethers throws on status 0; the receipt is on the error.
    const rc = e.receipt;
    if (rc) return { hash: tx.hash, status: rc.status, gasUsed: rc.gasUsed.toString(), block: rc.blockNumber };
    throw e;
  }
}

const ATTACK_GAS_LIMIT = 700000; // pay costs ~590k; 500k OOGs before the revert reason
const block = await provider.getBlockNumber();
const AMOUNT = 10000000000000000n; // 0.01 QOR
log(`contract: ${CONTRACT}`);
log(`merchant: ${MERCHANT} (payee for the genuine invoice)`);
log(`payer: ${payer.address} block: ${block}`);

// ---- 0. verify() view: genuine signature verifies on chain (eth_call) ----
const inv0 = buildInvoice({ contract: CONTRACT, merchant: MERCHANT, payee: MERCHANT, amountWei: AMOUNT, orderId: 'coffee-001', expiryBlock: block + 1000, nonce: '1' });
const sig0 = sign(inv0.message);
const v0 = await checkout.verify(ethers.toUtf8Bytes(inv0.json), sig0);
log(`verify() genuine: merchant=${v0[0]} registered=${v0[1]} possessionProven=${v0[2]} valid=${v0[3]} invoiceHash=${v0[4]}`);

// ---- 1. genuine pay (skipped if already paid on chain) ----
const inv1 = inv0;
const sig1 = sig0;
log(`invoiceHash: ${inv1.invoiceHash}`);
const alreadyPaid = await checkout.paid(inv1.invoiceHash);
if (alreadyPaid) {
  log('GENUINE PAY already executed on chain (invoiceHash paid) — skipping resend');
} else {
log(`staticCall genuine: ${await tryStaticCall(inv1.json, sig1, AMOUNT)}`);
const est1 = await checkout.pay.estimateGas(ethers.toUtf8Bytes(inv1.json), sig1, { value: AMOUNT });
log(`pay eth_estimateGas: ${est1.toString()}`);
const gasLimit1 = (est1 * 110n) / 100n;
const merchantBefore = await provider.getBalance(MERCHANT);
const r1 = await sendPay(inv1.json, sig1, AMOUNT, gasLimit1);
log(`GENUINE PAY tx: ${r1.hash} status=${r1.status} block=${r1.block} gasLimit=${gasLimit1} gasUsed(receipt)=${r1.gasUsed}`);
log(`explorer: https://explore.qore.network/tx/${r1.hash}`);
const merchantAfter = await provider.getBalance(MERCHANT);
log(`merchant balance change wei: ${(merchantAfter - merchantBefore).toString()} (expect ${AMOUNT})`);
log(`paid(invoiceHash) on chain: ${await checkout.paid(inv1.invoiceHash)}`);
const rc1 = await provider.getTransactionReceipt(r1.hash);
const paidTopic = ethers.id('Paid(bytes32,address,address,uint256)');
const paidLog = rc1.logs.find((l) => l.topics[0] === paidTopic);
log(`Paid event present: ${!!paidLog}${paidLog ? ` invoiceHash=0x${paidLog.topics[1].slice(2)} merchant=${'0x' + paidLog.topics[2].slice(26)} payer=${'0x' + paidLog.topics[3].slice(26)}` : ''}`);
}

// ---- 2. swapped payee (same sig, payee rewritten) ----
const inv2 = buildInvoice({ contract: CONTRACT, merchant: MERCHANT, payee: '0x2222222222222222222222222222222222222222', amountWei: AMOUNT, orderId: 'coffee-001', expiryBlock: block + 1000, nonce: '1' });
// NOTE: inv2's message differs from inv1's (payee field), but sig1 is the
// genuine signature over inv1's message — exactly the malware scenario.
log(`staticCall swapped-payee: ${await tryStaticCall(inv2.json, sig1, AMOUNT)}`);
const r2 = await sendPay(inv2.json, sig1, AMOUNT, ATTACK_GAS_LIMIT);
log(`SWAPPED-PAYEE tx: ${r2.hash} status=${r2.status} (expect 0) block=${r2.block} gasUsed(receipt)=${r2.gasUsed}`);
log(`explorer: https://explore.qore.network/tx/${r2.hash}`);

// ---- 3. replay of the genuine invoice ----
log(`staticCall replay: ${await tryStaticCall(inv1.json, sig1, AMOUNT)}`);
const r3 = await sendPay(inv1.json, sig1, AMOUNT, ATTACK_GAS_LIMIT);
log(`REPLAY tx: ${r3.hash} status=${r3.status} (expect 0) block=${r3.block} gasUsed(receipt)=${r3.gasUsed}`);
log(`explorer: https://explore.qore.network/tx/${r3.hash}`);

// ---- 4. expired invoice (fresh, signed, expiry = current block) ----
const blockNow = await provider.getBlockNumber();
const inv4 = buildInvoice({ contract: CONTRACT, merchant: MERCHANT, payee: MERCHANT, amountWei: AMOUNT, orderId: 'coffee-002', expiryBlock: blockNow, nonce: '2' });
const sig4 = sign(inv4.message);
log(`staticCall expired: ${await tryStaticCall(inv4.json, sig4, AMOUNT)}`);
const r4 = await sendPay(inv4.json, sig4, AMOUNT, ATTACK_GAS_LIMIT);
log(`EXPIRED tx: ${r4.hash} status=${r4.status} (expect 0) block=${r4.block} gasUsed(receipt)=${r4.gasUsed}`);
log(`explorer: https://explore.qore.network/tx/${r4.hash}`);

// ---- 5. SHA-256 orderIdHash (binding check must fire BEFORE signature) ----
// The old dashboard bug: orderIdHash = SHA-256(orderId) instead of
// keccak256. The invoice is signed correctly over its own (wrong-hash)
// canonical message, so the signature itself is valid — only the
// orderId <-> orderIdHash binding can reject it, and it must reject
// before pqcVerify is ever reached.
const sha256Hash = '0x' + createHash('sha256').update('coffee-003', 'utf8').digest('hex');
const inv5 = buildInvoice({ contract: CONTRACT, merchant: MERCHANT, payee: MERCHANT, amountWei: AMOUNT, orderId: 'coffee-003', expiryBlock: block + 1000, nonce: '3', orderIdHashOverride: sha256Hash });
const sig5 = sign(inv5.message);
log(`SHA-256 orderIdHash: ${sha256Hash} (keccak256 would be ${ethers.keccak256(ethers.toUtf8Bytes('coffee-003'))})`);
log(`staticCall sha256-binding: ${await tryStaticCall(inv5.json, sig5, AMOUNT)}`);
const r5 = await sendPay(inv5.json, sig5, AMOUNT, ATTACK_GAS_LIMIT);
log(`SHA256-BINDING tx: ${r5.hash} status=${r5.status} (expect 0) block=${r5.block} gasUsed(receipt)=${r5.gasUsed}`);
log(`explorer: https://explore.qore.network/tx/${r5.hash}`);

const out = `\n## Live tests (29 Nov 2026, Diana, v2 contract)\n\nPayer: \`${payer.address}\` (deployer, open EVM window). Merchant: \`${MERCHANT}\`.\nAmount per invoice: 0.01 QOR (10,000,000,000,000,000 wei). Signatures over the PREFIXED bytes; swapped-payee reverts with BadMerchantSignature().\n\n${results.map((r) => `- ${r}`).join('\n')}\n\nGas note: Diana receipt \`gasUsed\` is floored at 50% of the gas limit, so\nthe receipt numbers above are upper bounds when the limit was loose; the\n\`eth_estimateGas\` figure is the tighter estimate.\n`;
fs.appendFileSync(new URL('../docs/DEPLOY.md', import.meta.url), out);
log('appended results to docs/DEPLOY.md');

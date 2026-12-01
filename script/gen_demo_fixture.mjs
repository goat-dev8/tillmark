// Regenerate the demo invoice fixture with the live test merchant key.
// Usage: node script/gen_demo_fixture.mjs [orderId]
//   orderId defaults to "demo-006".
// The merchant mnemonic comes from ~/workspace/user/files/env.txt
// (TILLMARK_MERCHANT_MNEMONIC) and is NEVER printed, logged, or written
// anywhere. The signature is over the PREFIXED bytes
// ("qorechain-msg-v1|qorechain-diana|" + canonical message), exactly as
// TillmarkCheckout.pay() verifies them. The fixture is verified on chain
// (Checkout.verify -> valid=true, paid(digest) -> false) before it is
// written to apps/web/src/lib/signatureFixture.json.
// The old fixtures (demo-001, demo-002, demo-003, demo-004) were all paid
// live on 29–30 Nov 2026 (demo-004: tx 0x2c42bb7d…, block 11010821),
// and demo-005 was paid live 1 Dec 2026 (tx 0xff3a3957…, block 11108747),
// so judges need a fresh unpaid one; a paid fixture can never demonstrate
// a genuine pay. demo-005 is paid now (1 Dec 2026, tx 0xff3a3957…,
// block 11108747 — the funding executor's MetaMask-import proof pay),
// so demo-006 is the current fixture (generated 1 Dec 2026).
import { ethers } from 'ethers';
import fs from 'fs';
import { randomInt } from 'node:crypto';
import * as pqc from '@qorechain/pqc';
import * as qs from '@qorechain/qoresign';

const EVM = 'https://evm-testnet.qore.host';
const PREFIX = 'qorechain-msg-v1|qorechain-diana|';
const provider = new ethers.JsonRpcProvider(EVM);
const dep = JSON.parse(fs.readFileSync(new URL('./deployment.json', import.meta.url)));
const CONTRACT = dep.address.toLowerCase();
const artifact = JSON.parse(fs.readFileSync(new URL('../out/TillmarkCheckout.sol/TillmarkCheckout.json', import.meta.url)));

const env = fs.readFileSync(process.env.HOME + '/workspace/user/files/env.txt', 'utf8');
const merchantMnemonic = env.split('\n').find((l) => l.startsWith('TILLMARK_MERCHANT_MNEMONIC='))?.slice('TILLMARK_MERCHANT_MNEMONIC='.length).trim();
if (!merchantMnemonic) throw new Error('no TILLMARK_MERCHANT_MNEMONIC in env.txt');
const merchantClassical = qs.deriveClassicalKey({ mnemonic: merchantMnemonic, type: 'eth_secp256k1' });
const merchantAddr = qs.addressFromPublicKey(merchantClassical.publicKey, 'eth_secp256k1');
const merchant = qs.deriveCanonicalPqKey({ mnemonic: merchantMnemonic, address: merchantAddr.bech32 });
const MERCHANT = merchantAddr.hex.toLowerCase();

const orderId = process.argv[2] ?? 'demo-006';
const block = await provider.getBlockNumber();
const AMOUNT = '10000000000000000'; // 0.01 QOR
const expiryBlock = block + 2_000_000;
const nonce = String(randomInt(1_000_000_000, 4_294_967_295));
const orderIdHash = ethers.keccak256(ethers.toUtf8Bytes(orderId)).toLowerCase();

const message = [
  'tillmark-invoice-v1', 'qorechain-diana', '9800', CONTRACT, MERCHANT, MERCHANT,
  AMOUNT, 'uqor', orderIdHash, String(expiryBlock), nonce,
].join('|');
const digest = ethers.keccak256(ethers.toUtf8Bytes(message)).toLowerCase();

// Sign the PREFIXED bytes, exactly as the contract verifies them.
const signedBytes = new TextEncoder().encode(PREFIX + message);
const sig = pqc.mldsa87.sign(merchant.secretKey, signedBytes);
if (sig.length !== 4627) throw new Error(`unexpected signature length ${sig.length}`);
if (!pqc.mldsa87.verify(merchant.publicKey, signedBytes, sig)) {
  throw new Error('local ML-DSA verify failed');
}
const signatureHex = Buffer.from(sig).toString('hex');
const publicKeyHex = Buffer.from(merchant.publicKey).toString('hex');
// No 0x prefix on either field — that is the fixture format the site and
// its tests expect (hexToBytes tolerates a prefix, the length tests do not).

// Canonical invoice JSON — the exact key order the contract parses.
const body = {
  version: 'tillmark-invoice-v1', chainId: 9800, contract: CONTRACT, merchant: MERCHANT,
  payee: MERCHANT, amount: AMOUNT, denom: 'uqor', orderId, orderIdHash,
  expiryBlock, nonce,
};
const invoiceJson = JSON.stringify(body);

// On-chain checks before writing anything.
const checkout = new ethers.Contract(CONTRACT, artifact.abi, provider);
const v = await checkout.verify(ethers.toUtf8Bytes(invoiceJson), sig);
console.log(`verify() on chain: merchant=${v[0]} registered=${v[1]} possessionProven=${v[2]} valid=${v[3]} invoiceHash=${v[4]}`);
if (!v[3]) throw new Error('Checkout.verify returned valid=false — fixture NOT written');
if (v[4].toLowerCase() !== digest) throw new Error('verify() invoiceHash does not match the computed digest');
const alreadyPaid = await checkout.paid(digest);
console.log(`paid(digest) on chain: ${alreadyPaid}`);
if (alreadyPaid) throw new Error('digest already paid on chain — pick a different orderId/nonce');

const fixture = {
  version: 'tillmark-invoice-v1',
  chainId: 9800,
  contract: CONTRACT,
  merchant: MERCHANT,
  payee: MERCHANT,
  amount: AMOUNT,
  denom: 'uqor',
  orderId,
  orderIdHash,
  expiryBlock,
  nonce,
  message,
  digest,
  id: digest.slice(2, 18),
  signatureHex,
  publicKeyHex,
  generatedAt: new Date().toISOString().slice(0, 10),
  note: 'Canonical demo invoice signed by the live test merchant (ML-DSA-87, PoP-proven). Signature is public by design and bound to this one invoice only. Regenerate if the contract address changes.',
};
const outPath = new URL('../apps/web/src/lib/signatureFixture.json', import.meta.url);
fs.writeFileSync(outPath, JSON.stringify(fixture, null, 2) + '\n');
console.log(`wrote ${outPath.pathname}`);
console.log(`merchant: ${MERCHANT}`);
console.log(`orderId: ${orderId}  nonce: ${nonce}  expiryBlock: ${expiryBlock} (head ${block})`);
console.log(`digest: ${digest}`);
console.log(`signature bytes: ${sig.length}  pubkey bytes: ${merchant.publicKey.length}`);

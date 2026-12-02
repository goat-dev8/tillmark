// verify-readme.mjs — re-checks every verifiable claim in README.md against
// the Diana testnet RPC, the live back ends, and the live web.
// Fails (exit 1) if ANY claim drifted: contract code, receipts, paid() state,
// merchant key status, snapshot counts, server/indexer health, or a dead link.
//
//   node scripts/verify-readme.mjs
//
// Run it after every deploy or fix, and update the README "Last verified"
// line in the same commit. Node >= 20, no extra install (uses the repo's
// ethers from the root node_modules).
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { ethers } = require('ethers');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RPC = 'https://evm-testnet.qore.host';
const EXPLORER = 'https://explore.qore.network';
const V2 = '0x52c2aEa7F7EF598801f27D8b2F2fFEFff9F5664e';
const V1 = '0x404d346148ca754257F6c24e673afA4bd32617B9';
const MERCHANT = '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f';
const DEPLOY_TX = '0x0fea711f1870ad42eec905acfca875a6932fb020ffd8c36a8ec236a85f8ab17c';
const DEPLOY_BLOCK = 10954801;
const CODE_HASH = '0xd1276827492feb1d73c3b805cce5340578937f930e4e94ec99555d91e9fefd3d';
// demo-001's pay is recorded in docs/DEPLOY.md, not in snapshot paid_txs.
// demo-004's pay (30 Nov 2026, block 11010821) is likewise recorded in the
// README proof table, not in the 29 Nov snapshot.
const DEMO001_TX = '0x604b6dbd5e6ea65dd255d5c250758cee3f4e24de4e11d67bd6b035cd0ccdd00e';
const DEMO004_TX = '0x2c42bb7df15cbb023f1ae1e88a6b7b72f359dd79ecb559b32e911ea9459e4b7d';
const DEMO005_TX = '0xff3a3957638fc51ba9febaa339a1dbac2c1c0bbbb83f8eeb4fa10c3455c95903';
// The current unpaid hero fixture (demo-006, generated 1 Dec 2026).
// demo-005 was paid live 1 Dec 2026 (tx above, block 11108747).
const DEMO006_DIGEST = '0xedef466c58b7a2ef87c12494a8474fd4422b0e0d290e07dbbc7971c6141dc404';
const QCAI_URL = 'https://dashboard.qorechain.io/audits/QCAIA-1795976622010-1A4CCE5F';
const SITE = 'https://tillmark-app.vercel.app';
const SERVER_HEALTH = 'https://tillmark-invoice-server.onrender.com/health';
const INDEXER_HEALTH = 'https://tillmark-indexer.onrender.com/health';
const INDEXER_PAID = 'https://tillmark-indexer.onrender.com/api/paid';

const failures = [];
const notes = [];
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures.push(`${name} ${detail}`);
}
function note(msg) { notes.push(msg); console.log('note  ' + msg); }

async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`RPC ${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}
async function getJson(url, timeoutMs = 30000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}
async function getOk(url, timeoutMs = 30000) {
  // YouTube (and some hosts) refuse fetches with no User-Agent; send a browser
  // one so the check models what a reader's browser sees.
  const res = await fetch(url, { method: 'GET', redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36' }, signal: AbortSignal.timeout(timeoutMs) });
  return res.status;
}

const snapshot = JSON.parse(readFileSync(path.join(ROOT, 'apps/web/public/snapshot.json'), 'utf8'));
const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const artifact = JSON.parse(readFileSync(path.join(ROOT, 'out/TillmarkCheckout.sol/TillmarkCheckout.json'), 'utf8'));

// --- 1. Chain ---------------------------------------------------------------
const chainId = await rpc('eth_chainId', []);
check('chain id is Diana (9800)', chainId === '0x2648', chainId);
const head = parseInt(await rpc('eth_blockNumber', []), 16);
check('chain head is past the v2 deploy block', head > DEPLOY_BLOCK, `head=${head}`);

// --- 2. Contract code --------------------------------------------------------
const code = await rpc('eth_getCode', [V2, 'latest']);
check('v2 code is 12,160 bytes', (code.length - 2) / 2 === 12160, `${(code.length - 2) / 2} bytes`);
check('v2 code hash matches the source build', ethers.keccak256(code) === CODE_HASH, ethers.keccak256(code));
check('artifact deployedBytecode hash matches live code', ethers.keccak256(artifact.deployedBytecode.object) === CODE_HASH);

// --- 3. Deploy tx ------------------------------------------------------------
const deployRc = await rpc('eth_getTransactionReceipt', [DEPLOY_TX]);
check('deploy tx status 1', deployRc && parseInt(deployRc.status, 16) === 1);
check('deploy tx block is 10954801', deployRc && parseInt(deployRc.blockNumber, 16) === DEPLOY_BLOCK);

// --- 4. Snapshot counts -------------------------------------------------------
check('snapshot paid count is 9', snapshot.paid === 9 && snapshot.paid_txs.length === 9, `paid=${snapshot.paid} txs=${snapshot.paid_txs.length}`);
check('snapshot refusal count is 18', snapshot.refusals === 18 && snapshot.refusal_txs.length === 18, `refusals=${snapshot.refusals} txs=${snapshot.refusal_txs.length}`);
check('snapshot invoice count is 9', snapshot.invoices === 9 && snapshot.invoice_hashes.length === 9);

// --- 5. Paid txs: receipt + Paid event + paid() ------------------------------
const paidSel = ethers.keccak256(ethers.toUtf8Bytes('paid(bytes32)')).slice(0, 10);
const allPaid = [...new Set([...snapshot.paid_txs, DEMO001_TX, DEMO004_TX, DEMO005_TX])];
for (const txHash of allPaid) {
  const rc = await rpc('eth_getTransactionReceipt', [txHash]);
  const okStatus = rc && parseInt(rc.status, 16) === 1;
  const to = rc ? rc.to.toLowerCase() : '';
  const okTo = to === V2.toLowerCase() || to === V1.toLowerCase();
  const log = rc && rc.logs[0];
  const invoiceHash = log ? log.topics[1] : null;
  const amount = log ? BigInt(log.data) : 0n;
  check(`pay ${txHash.slice(0, 10)}… status 1, 1 Paid log, 0.01 QOR`, okStatus && okTo && rc.logs.length === 1 && amount === 10000000000000000n,
    rc ? `status=${parseInt(rc.status, 16)} to=${to.slice(0, 10)}… block=${parseInt(rc.blockNumber, 16)} logs=${rc.logs.length}` : 'no receipt');
  if (invoiceHash) {
    const data = paidSel + invoiceHash.slice(2);
    const paidRes = await rpc('eth_call', [{ to: rc.to, data }, 'latest']);
    check(`pay ${txHash.slice(0, 10)}… paid(${invoiceHash.slice(0, 10)}…) is true`, BigInt(paidRes) === 1n);
  }
}
// Every snapshot invoice_hash must be a real paid invoice hash (Paid event).
{
  const eventHashes = new Set();
  for (const txHash of allPaid) {
    const rc = await rpc('eth_getTransactionReceipt', [txHash]);
    if (rc && rc.logs[0]) eventHashes.add(rc.logs[0].topics[1].toLowerCase());
  }
  for (const h of snapshot.invoice_hashes) {
    check(`snapshot invoice_hash ${h.slice(0, 10)}… is a real Paid-event hash`, eventHashes.has(h.toLowerCase()));
  }
}

// --- 6. Refusals: every one reverted, zero logs -------------------------------
for (const txHash of snapshot.refusal_txs) {
  const rc = await rpc('eth_getTransactionReceipt', [txHash]);
  const ok = rc && parseInt(rc.status, 16) === 0 && rc.logs.length === 0;
  check(`refusal ${txHash.slice(0, 10)}… status 0, 0 logs`, ok,
    rc ? `status=${parseInt(rc.status, 16)} block=${parseInt(rc.blockNumber, 16)} logs=${rc.logs.length}` : 'no receipt');
}

// --- 7. Merchant key status (live precompile read) ----------------------------
{
  const sel = ethers.keccak256(ethers.toUtf8Bytes('pqcKeyStatus(address)')).slice(0, 10);
  const data = sel + '000000000000000000000000' + MERCHANT.slice(2);
  const raw = await rpc('eth_call', [{ to: '0x0000000000000000000000000000000000000a02', data }, 'latest']);
  const [registered, algorithmId, pubkey, possessionProven] =
    ethers.AbiCoder.defaultAbiCoder().decode(['bool', 'uint8', 'bytes', 'bool'], raw);
  check('merchant key registered', registered === true, String(registered));
  check('merchant key algorithmId is 1 (ML-DSA-87)', Number(algorithmId) === 1, String(algorithmId));
  check('merchant pubkey is 2,592 bytes', ethers.getBytes(pubkey).length === 2592, `${ethers.getBytes(pubkey).length} bytes`);
  check('merchant possession proven', possessionProven === true, String(possessionProven));
}

// --- 8. Live back ends ---------------------------------------------------------
{
  const health = await getJson(SERVER_HEALTH);
  check('invoice server /health ok', health.ok === true);
  check('invoice server points at v2 checkout', (health.checkoutAddress || '').toLowerCase() === V2.toLowerCase(), health.checkoutAddress);
  check('invoice server relayer configured', health.relayerConfigured === true);
}
{
  const health = await getJson(INDEXER_HEALTH);
  check('indexer /health ok', health.ok === true);
  check('indexer points at v2 checkout', (health.checkoutAddress || '').toLowerCase() === V2.toLowerCase(), health.checkoutAddress);
  check('indexer has no scan error', health.lastError === null, String(health.lastError));
  check('indexer paidCount is at least 3 (v2 pays)', typeof health.paidCount === 'number' && health.paidCount >= 3, `paidCount=${health.paidCount}`);
  const paid = await getJson(INDEXER_PAID);
  check('indexer /api/paid lists the v2 pays', Array.isArray(paid) && paid.length >= 3, `${paid.length} entries`);
  for (const entry of paid) {
    check(`indexer entry ${entry.txHash.slice(0, 10)}… is a verified pay`, allPaid.includes(entry.txHash));
  }
}

// --- 8b. Current demo fixture is demo-006, unpaid -------------------------
{
  const fixture = JSON.parse(readFileSync(path.join(ROOT, 'apps/web/src/lib/signatureFixture.json'), 'utf8'));
  check('fixture orderId is demo-006', fixture.orderId === 'demo-006', fixture.orderId);
  check('fixture digest matches the recorded demo-006 digest', (fixture.digest || '').toLowerCase() === DEMO006_DIGEST, fixture.digest);
  check('fixture digest is keccak256 of its canonical message', ethers.keccak256(ethers.toUtf8Bytes(fixture.message)) === DEMO006_DIGEST);
  check('fixture orderIdHash is keccak256("demo-006")', fixture.orderIdHash.toLowerCase() === ethers.keccak256(ethers.toUtf8Bytes('demo-006')));
  const paidRes = await rpc('eth_call', [{ to: V2, data: paidSel + DEMO006_DIGEST.slice(2) }, 'latest']);
  check('demo-006 paid(digest) is false (fresh unpaid fixture)', BigInt(paidRes) === 0n, paidRes);
  check('README names the demo-006 digest', readme.toLowerCase().includes(DEMO006_DIGEST));
}

// --- 9. README carries the verified facts --------------------------------------
for (const [name, needle] of [
  ['README names the v2 contract', V2.toLowerCase()],
  ['README names the deploy tx', DEPLOY_TX.toLowerCase()],
  ['README names the code hash', CODE_HASH.toLowerCase()],
  ['README links the QCAI report', 'QCAIA-1795976622010-1A4CCE5F'],
  ['README names the demo-004 pay tx', DEMO004_TX.toLowerCase()],
  ['README names the demo-005 pay tx', DEMO005_TX.toLowerCase()],
  ['README states 9 paid / 18 refused', null],
  ['README has a Last verified line', 'Last verified:'],
]) {
  if (needle) check(name, readme.toLowerCase().includes(needle.toLowerCase()));
  else check(name, /9 paid/.test(readme) && /18 refused/.test(readme));
}

// --- 10. Every link in the README answers ---------------------------------------
{
  const urls = [...new Set([...readme.matchAll(/https?:\/\/[^\s)>"'`]+/g)].map((m) => m[0].replace(/[.,;]+$/, '')))];
  // The QCAI dashboard is a signed-in JS app: it answers 200 with a shell.
  // That proves the link is live, not that the score is readable from it.
  note(`checking ${urls.length} links from README.md …`);
  const pool = 5;
  let i = 0;
  const runOne = async () => {
    while (i < urls.length) {
      const url = urls[i++];
      try {
        const status = await getOk(url);
        check(`link ${url.slice(0, 90)}`, status >= 200 && status < 400, `HTTP ${status}`);
      } catch (e) {
        check(`link ${url.slice(0, 90)}`, false, String(e.message || e).slice(0, 120));
      }
    }
  };
  await Promise.all(Array.from({ length: pool }, runOne));
}
{
  // Relative links must exist on disk.
  const rels = [...new Set([...readme.matchAll(/\[[^\]]*\]\((?!https?:|#|mailto:)([^)]+)\)/g)].map((m) => m[1].split('#')[0]))].filter(Boolean);
  for (const rel of rels) {
    check(`relative link ${rel} exists`, existsSync(path.join(ROOT, rel)));
  }
}

console.log('');
if (failures.length) {
  console.log(`VERIFY-README: ${failures.length} FAILURE(S) — the README has drifted. Fix the claim or the code, then re-run.`);
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
console.log(`VERIFY-README: all checks passed (chain head ${head}). README matches the chain.`);

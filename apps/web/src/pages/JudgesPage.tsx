import { Link } from 'react-router-dom';
import { FastPath } from '../components/FastPath';
import { CONTRACT_ADDRESS, CONTRACT_DEPLOYED, DEMO_CANONICAL, DEMO_INVOICE, EXPLORER, ML_DSA_87_SIG_BYTES, explorerAddress, explorerTx, fromWei } from '../lib/chain';

export function JudgesPage() {
  return (
    <div className="tm-page" data-testid="judges-page">
      <h1>Judges — verify in sixty seconds</h1>
      <p className="tm-lead">No setup. No wallet needed for steps 1–4.</p>
      <ol className="tm-steps">
        <li><strong>0:00 — Open the demo invoice.</strong> <Link to="/pay/demo">/pay/demo</Link> shows the payee, amount and merchant before any payment.</li>
        <li><strong>0:15 — Press the DEMO malware button.</strong> The payee visibly changes; press Pay and read the refusal: the transaction reverts with BadMerchantSignature() — the signature does not match the swapped payee, so no funds move.</li>
        <li><strong>0:30 — Restore the payee and open the raw payload.</strong> The confirm sheet shows the invoice in plain Key/Value rows — merchant, payee, amount, order, expiry, nonce — with the raw canonical message in the open details box below it.</li>
        <li><strong>0:45 — Check the signature bytes.</strong> <span className="tm-mono">apps/web/src/lib/signatureFixture.json</span> — a real ML-DSA-87 signature, {ML_DSA_87_SIG_BYTES.toLocaleString()} bytes, generated and verified in Node before commit.</li>
        <li><strong>1:00 — Read the chain facts.</strong> Chain id 9800, RPC <span className="tm-mono">https://evm-testnet.qore.host</span>, explorer <a href={EXPLORER} target="_blank" rel="noreferrer">{EXPLORER}</a>. Contract: {CONTRACT_DEPLOYED ? <>deployed — <a href={explorerAddress(CONTRACT_ADDRESS)} target="_blank" rel="noreferrer">{CONTRACT_ADDRESS}</a></> : 'not deployed yet — the demo runs on the fixture key, stated on every page'}.</li>
      </ol>
      <FastPath showNoWalletNote={false} />
      <p className="tm-notice">Honest limits, stated plainly: the checkout contract is deployed on Diana — <a href={explorerAddress(CONTRACT_ADDRESS)} target="_blank" rel="noreferrer">{CONTRACT_ADDRESS}</a> — and genuine pays plus swapped-payee, replay and expired reverts are recorded in <span className="tm-mono">docs/DEPLOY.md</span>. The demo invoice ({DEMO_CANONICAL.orderId}) is signed by the live test merchant (key rotated 29 Nov 2026); its signature is public by design and bound to this one invoice only, so its refusal in the browser is a pre-flight check of the same message math the contract runs; a real payment needs a payer with a registered PQ key and an open EVM window. The previous demo invoice (demo-001) was paid live on 29 Nov 2026 — <a href={explorerTx('0x604b6dbd5e6ea65dd255d5c250758cee3f4e24de4e11d67bd6b035cd0ccdd00e')} target="_blank" rel="noreferrer">tx 0x604b…</a>, block 10,960,770 — and this fixture (demo-002) has since been paid live too, in test-loop-1 fix verification — <a href={explorerTx('0xe3e6689c0a70e40bd480982a22c3cbb101866681c872d7e0776601c6de266e4a')} target="_blank" rel="noreferrer">tx 0xe3e668…</a>, block 10,964,508. The tamper demo still works on the paid fixture: a swapped payee reverts with BadMerchantSignature — <a href={explorerTx('0xa5770b4515b5d1b2669477743cf43438d6b6525a7d0c97532707167700161b16')} target="_blank" rel="noreferrer">tx 0xa5770b…</a>, block 10,964,547 — because pay() checks paid[] for the submitted body, and the tampered body has a different digest. /pay/demo reads paid() from the chain on every load, so a consumed fixture can never be mistaken for an unpaid one. Testnet QOR is not money. Counts on the landing page are team test runs.</p>
      <p><Link className="tm-btn tm-btn--primary" to="/pay/demo"><span>Open the demo invoice</span></Link></p>
      <p>Demo merchant: <span className="tm-mono">{DEMO_INVOICE.merchant}</span> · amount {fromWei(BigInt(DEMO_CANONICAL.amount))} QOR (testnet) · order <span className="tm-mono">{DEMO_CANONICAL.orderId}</span> · order hash <span className="tm-mono">{DEMO_CANONICAL.orderIdHash.slice(0, 18)}…</span></p>
    </div>
  );
}

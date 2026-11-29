import { Link } from 'react-router-dom';
import { FastPath } from '../components/FastPath';
import { FactList } from '../components/bits';
import { CONTRACT_ADDRESS, CONTRACT_DEPLOYED, DEMO_CANONICAL, DEMO_INVOICE, EXPLORER, ML_DSA_87_SIG_BYTES, explorerAddress, explorerTx, fromWei } from '../lib/chain';

export function JudgesPage() {
  return (
    <div className="tm-page" data-testid="judges-page">
      <h1>Judges — verify in sixty seconds</h1>
      <p className="tm-lead">No setup. No wallet needed for steps 1–4.</p>
      <ol className="tm-steps">
        <li><strong>0:00 — Open the demo invoice.</strong> <Link to="/pay/demo">/pay/demo</Link> shows the payee, amount and merchant before any payment.</li>
        <li><strong>0:15 — Press the DEMO malware button.</strong> The payee changes; press Pay — the transaction reverts with BadMerchantSignature, no funds move.</li>
        <li><strong>0:30 — Restore the payee.</strong> The confirm sheet shows the invoice as Key/Value rows — merchant, payee, amount, order, expiry, nonce — with the raw canonical message below.</li>
        <li><strong>0:45 — Check the signature bytes.</strong> <span className="tm-mono">apps/web/src/lib/signatureFixture.json</span> — a real ML-DSA-87 signature, {ML_DSA_87_SIG_BYTES.toLocaleString()} bytes, made with the live test merchant's key and verified in Node before commit.</li>
        <li><strong>1:00 — Read the chain facts.</strong> Chain id 9800, RPC <span className="tm-mono">https://evm-testnet.qore.host</span>, explorer <a href={EXPLORER} target="_blank" rel="noreferrer">{EXPLORER}</a>. Contract: {CONTRACT_DEPLOYED ? <>deployed — <a href={explorerAddress(CONTRACT_ADDRESS)} target="_blank" rel="noreferrer">{CONTRACT_ADDRESS}</a></> : 'not deployed yet — the demo runs on the live test merchant\'s key, stated on every page'}.</li>
      </ol>
      <FastPath showNoWalletNote={false} />
      <FactList
        title="Chain facts"
        rows={[
          {
            label: 'Contract',
            value: CONTRACT_DEPLOYED
              ? (<>Deployed on Diana — <a href={explorerAddress(CONTRACT_ADDRESS)} target="_blank" rel="noreferrer">{CONTRACT_ADDRESS}</a></>)
              : 'Not deployed yet — the demo runs on the live test merchant\'s key.',
            chip: { text: 'Live', tone: 'live' },
          },
          {
            label: 'Demo invoice',
            value: (<>Order <span className="tm-mono">{DEMO_CANONICAL.orderId}</span>, signed by the live test merchant — the fixture signature's public key matches the key registered on chain, byte for byte. The signature is public by design, bound to this one invoice only.</>),
            chip: { text: 'Signed', tone: 'ok' },
          },
          {
            label: 'Demo-001 paid',
            value: (<><a href={explorerTx('0x604b6dbd5e6ea65dd255d5c250758cee3f4e24de4e11d67bd6b035cd0ccdd00e')} target="_blank" rel="noreferrer">tx 0x604b…</a>, block 10,960,770.</>),
            chip: { text: 'On chain', tone: 'recorded' },
          },
          {
            label: 'Demo-002 paid',
            value: (<><a href={explorerTx('0xe3e6689c0a70e40bd480982a22c3cbb101866681c872d7e0776601c6de266e4a')} target="_blank" rel="noreferrer">tx 0xe3e668…</a>, block 10,964,508.</>),
            chip: { text: 'On chain', tone: 'recorded' },
          },
          {
            label: 'Tamper revert',
            value: (<>Swapped payee reverts with BadMerchantSignature — <a href={explorerTx('0xa5770b4515b5d1b2669477743cf43438d6b6525a7d0c97532707167700161b16')} target="_blank" rel="noreferrer">tx 0xa5770b…</a>, block 10,964,547.</>),
            chip: { text: 'On chain', tone: 'recorded' },
          },
          {
            label: 'Limits',
            value: 'A real payment needs a payer with a registered PQ key and an open EVM window. Testnet QOR is not money. Counts are team test runs.',
          },
        ]}
      />
      <p><Link className="tm-btn tm-btn--primary" to="/pay/demo"><span>Open the demo invoice</span></Link></p>
      <FactList
        title="Demo invoice"
        rows={[
          { label: 'Merchant', value: <span className="tm-mono tm-break">{DEMO_INVOICE.merchant}</span>, chip: { text: 'Fixture', tone: 'muted' } },
          { label: 'Amount', value: `${fromWei(BigInt(DEMO_CANONICAL.amount))} QOR (testnet)` },
          { label: 'Order', value: <span className="tm-mono">{DEMO_CANONICAL.orderId}</span> },
          { label: 'Order hash', value: <span className="tm-mono">{DEMO_CANONICAL.orderIdHash.slice(0, 18)}…</span> },
        ]}
      />
    </div>
  );
}

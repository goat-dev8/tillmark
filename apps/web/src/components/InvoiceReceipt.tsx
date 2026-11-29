import type { InvoiceBody } from '../lib/chain';
import { buildInvoiceMessage, fromWei, shortAddr, shortHash } from '../lib/chain';

export function InvoiceReceipt({ body, txHash, status }: { body: InvoiceBody; txHash?: string; status: 'Paid' | 'Unpaid' | 'Refused' | 'Signed' | 'Not sent' }) {
  return (
    <article className="tm-receipt" data-testid="invoice-receipt">
      <p className="tm-receipt__head">TILLMARK · RECEIPT</p>
      <dl className="tm-kv">
        <div><dt>Status</dt><dd>{status}</dd></div>
        <div><dt>Merchant</dt><dd className="tm-mono">{shortAddr(body.merchant)}</dd></div>
        <div><dt>Payee</dt><dd className="tm-mono">{shortAddr(body.payee)}</dd></div>
        <div><dt>Amount</dt><dd>{fromWei(BigInt(body.amountWei))} QOR (testnet)</dd></div>
        <div><dt>Order</dt><dd className="tm-mono">{shortHash(`0x${body.orderIdHash}`)}</dd></div>
        <div><dt>Expiry block</dt><dd>{body.expiryBlock.toLocaleString()}</dd></div>
        <div><dt>Nonce</dt><dd>{body.nonce}</dd></div>
        {txHash && <div><dt>Tx</dt><dd className="tm-mono">{shortHash(txHash)}</dd></div>}
      </dl>
      <details open>
        <summary>Raw canonical message</summary>
        <pre className="tm-mono tm-raw">{buildInvoiceMessage(body)}</pre>
      </details>
      <p className="tm-receipt__foot">Testnet QOR is not money.</p>
    </article>
  );
}

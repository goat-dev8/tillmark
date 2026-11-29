import { Link } from 'react-router-dom';

/**
 * The judge fast path — one minute, with a wallet. The no-wallet path
 * (open the demo, press the malware button, read the refusal) already lives
 * on the Judges page; this is the with-a-wallet minute that ends in a real
 * payment or a verification.
 */
export function FastPath({ showNoWalletNote = true }: { showNoWalletNote?: boolean }) {
  return (
    <section className="tm-fastpath" data-testid="fast-path" aria-label="One minute, with a wallet">
      <h2>One minute, with a wallet</h2>
      <ol className="tm-fastpath__steps">
        <li>
          <strong>Connect</strong> — QoreX (or any EVM wallet) on the Diana testnet, chain 9800.
          A browser wallet works too: create one on the Pay page and fund it with testnet QOR.
        </li>
        <li>
          <strong>Sign</strong> — one free proof: a short message, no transaction, no fee.
          QoreX shows you exactly what you sign before you approve.
        </li>
        <li>
          <strong>Pay or verify</strong> — pay the demo invoice on <Link to="/pay/demo">/pay/demo</Link>, or check a hash on <Link to="/check">/check</Link>.
        </li>
      </ol>
      {showNoWalletNote && (
        <p className="tm-form__note">
          No wallet? The same check without one is on <Link to="/judges">the Judges page</Link> — open the demo, press the malware button, read the refusal.
        </p>
      )}
    </section>
  );
}

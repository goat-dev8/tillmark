import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { InvoiceReceipt } from '../components/InvoiceReceipt';
import { QrCode } from '../components/QrCode';
import { useReview } from '../components/SignReviewHost';
import { WalletConnect, useWallet } from '../components/WalletConnect';
import { FactList } from '../components/bits';
import {
  CONTRACT_DEPLOYED,
  DEMO_CANONICAL,
  DEMO_DIGEST,
  DEMO_SIGNATURE_HEX,
  ML_DSA_87_PUBKEY_BYTES,
  broadcastPay,
  buildCanonicalMessage,
  buildQrPayload,
  canonicalInvoiceDigest,
  decodeInvoiceId,
  decodePayLink,
  encodeCanonicalInvoiceBody,
  encodePayLink,
  explorerTx,
  fetchBlockNumber,
  fetchInvoiceEnvelope,
  fetchInvoiceVerification,
  fetchKeyStatus,
  fetchMerchantRecord,
  fetchPaidOnChain,
  fetchSignature,
  fromWei,
  shortAddr,
  shortHash,
  toLegacyBody,
  verifyQrPayload,
  type CanonicalInvoiceBody,
  type InvoiceVerification,
  type KeyStatus,
  type MerchantRecord,
  type QrPayload,
} from '../lib/chain';

type PaySource =
  | { kind: 'demo'; body: CanonicalInvoiceBody; digest: string; signature: string; qr: QrPayload }
  | { kind: 'qr'; body: CanonicalInvoiceBody; digest: string; signature: string | null; qr: QrPayload }
  | { kind: 'legacy'; body: CanonicalInvoiceBody | null; legacyId: string }
  | { kind: 'invalid'; reason: string };

/** The last broadcast for one invoice digest, kept in this browser so a
 *  fresh load still shows the tx hash (N-5, 29 Nov 2026). The in-memory
 *  result used to be the only place the hash appeared: reload and it was
 *  gone, and the result only rendered the short form — so a hash
 *  searched by its full text was never found on the page. */
type LastBroadcast = {
  txHash: string;
  status: 'pending' | 'paid' | 'reverted' | 'unknown';
  blockNumber: number | null;
  revertReason: string | null;
  tampered: boolean;
  at: string;
};

function broadcastKey(digest: string) {
  return `tm-last-broadcast-${digest.toLowerCase()}`;
}

function readLastBroadcast(digest: string): LastBroadcast | null {
  try {
    const raw = localStorage.getItem(broadcastKey(digest));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastBroadcast;
    if (typeof parsed.txHash !== 'string' || !parsed.txHash.startsWith('0x')) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parsePayId(id: string | undefined): PaySource {
  if (!id) return { kind: 'invalid', reason: 'No invoice in this link.' };
  if (id === 'demo') {
    const qr = buildQrPayload({ id: DEMO_DIGEST.slice(2, 18), url: `${location.origin}/pay/demo`, digest: DEMO_DIGEST, body: DEMO_CANONICAL });
    return { kind: 'demo', body: DEMO_CANONICAL, digest: DEMO_DIGEST, signature: DEMO_SIGNATURE_HEX, qr };
  }
  // Canonical QR/link payload first: { v, id, url, digest, body }.
  try {
    const qr = decodePayLink(id);
    const check = verifyQrPayload(qr);
    if (!check.ok) return { kind: 'invalid', reason: check.reason };
    return { kind: 'qr', body: qr.body, digest: qr.digest, signature: null, qr };
  } catch {
    // Not a QR payload — fall through to the legacy body-in-link format.
  }
  try {
    decodeInvoiceId(id);
    // A legacy link carries no orderId, so the contract cannot verify it
    // (it needs keccak256(orderId) == orderIdHash). Show it, refuse to pay.
    return { kind: 'legacy', body: null, legacyId: id };
  } catch {
    return { kind: 'invalid', reason: 'This pay link does not decode to a valid invoice body. Check the link or ask the merchant to send a fresh one.' };
  }
}

export function PayPage() {
  useEffect(() => { document.title = 'Tillmark — Pay an invoice'; }, []);
  const { id } = useParams<{ id: string }>();
  const { requestReview } = useReview();
  const wallet = useWallet();
  const [tampered, setTampered] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [sigState, setSigState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [signature, setSignature] = useState<string | null>(null);
  const [keyStatus, setKeyStatus] = useState<KeyStatus>({ raw: null, registered: false, algorithmId: null, pubkeyBytes: null, possessionProven: null, pending: true });
  const [verifyState, setVerifyState] = useState<InvoiceVerification | null>(null);
  const [merchantRecord, setMerchantRecord] = useState<MerchantRecord | null>(null);
  const [blockNow, setBlockNow] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ kind: 'paid' | 'refused'; text: string; txHash?: string } | null>(null);
  // Last broadcast for this invoice, restored from this browser on load
  // so the tx hash survives a reload (N-5).
  const [lastBroadcast, setLastBroadcast] = useState<LastBroadcast | null>(null);
  // Live paid state, re-read from the chain on load and whenever the wallet
  // or network changes — a fresh load must never show "Unpaid" for an
  // invoice the chain already marks paid (test loop 1, T-3). `null` means
  // the read has not answered yet (or failed); it is never shown as Unpaid.
  const [paidOnChain, setPaidOnChain] = useState<boolean | null>(null);

  const source = useMemo(() => parsePayId(id), [id]);
  const body: CanonicalInvoiceBody | null = source.kind === 'demo' || source.kind === 'qr' ? source.body : null;
  const digest = source.kind === 'demo' || source.kind === 'qr' ? source.digest : null;

  // The DEMO malware swap: visibly rewrites the payee before paying.
  // The swapped body is what gets broadcast — the contract reverts it.
  const shownBody = useMemo(() => {
    if (!body || !tampered) return body;
    return { ...body, payee: '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef' };
  }, [body, tampered]);
  const shownDigest = useMemo(() => (shownBody ? canonicalInvoiceDigest(shownBody) : null), [shownBody]);

  useEffect(() => {
    if (source.kind === 'demo') {
      setSignature(DEMO_SIGNATURE_HEX);
      setSigState('ready');
    } else if (source.kind === 'qr') {
      setSigState('loading');
      setSignature(null);
      // The QR carries the short URL the signature is fetched from.
      fetchInvoiceEnvelope(source.qr.url)
        .then((env) => {
          if (env && env.digest.toLowerCase() === source.qr.digest.toLowerCase()) {
            setSignature(env.signature);
            setSigState('ready');
          } else {
            return fetchSignature(source.qr.id).then((s) => {
              setSignature(s);
              setSigState(s ? 'ready' : 'missing');
            });
          }
        })
        .catch(() => setSigState('missing'));
    } else {
      setSigState('missing');
      setSignature(null);
    }
    if (body) {
      setKeyStatus({ raw: null, registered: false, algorithmId: null, pubkeyBytes: null, possessionProven: null, pending: true });
      fetchKeyStatus(body.merchant)
        .then((k) => setKeyStatus(k))
        .catch(() => setKeyStatus({ raw: null, registered: false, algorithmId: null, pubkeyBytes: null, possessionProven: null, pending: false, error: 'key status read failed' }));
    }
    fetchBlockNumber().then((b) => setBlockNow(b)).catch(() => undefined);
  }, [source, body, id]);

  // Live on-chain signature check (Checkout.verify, eth_call) + merchant
  // registry read, for the invoice as shown — including the tampered view,
  // so the malware demo shows verify() returning valid=false before the
  // broadcast. 'unavailable' (no verify() on the deployed contract yet)
  // never blocks a payment; 'invalid' does, unless this is the tamper lab.
  useEffect(() => {
    if (!shownBody || sigState !== 'ready' || !signature) {
      setVerifyState(null);
      return;
    }
    let cancelled = false;
    setVerifyState(null);
    fetchInvoiceVerification(encodeCanonicalInvoiceBody(shownBody), signature)
      .then((v) => { if (!cancelled) setVerifyState(v); })
      .catch(() => { if (!cancelled) setVerifyState(null); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownBody, sigState, signature]);

  useEffect(() => {
    if (!body) {
      setMerchantRecord(null);
      return;
    }
    let cancelled = false;
    fetchMerchantRecord(body.merchant)
      .then((r) => { if (!cancelled) setMerchantRecord(r); })
      .catch(() => { if (!cancelled) setMerchantRecord(null); });
    return () => { cancelled = true; };
  }, [body]);

  // Paid state is about the invoice as signed (the original digest), never
  // the tampered view — the tampered body has a different digest and its
  // own paid[] slot, which is always false.
  // A read that answers nothing (RPC hiccup, empty return, aborted call)
  // is retried a few times instead of leaving "Checking" on screen
  // forever: a stuck paid read used to strand the receipt on "Reading
  // paid()…" with no recovery, and a paid invoice never showed Paid.
  useEffect(() => {
    if (!digest) {
      setPaidOnChain(null);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    setPaidOnChain(null);
    const read = () => {
      attempts += 1;
      fetchPaidOnChain(digest)
        .then((p) => {
          if (cancelled) return;
          if (p !== null) {
            setPaidOnChain(p);
            return;
          }
          if (attempts < 5) timer = setTimeout(read, 2000);
        })
        .catch(() => {
          if (cancelled) return;
          if (attempts < 5) timer = setTimeout(read, 2000);
        });
    };
    read();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // Re-read when the wallet or network changes: a pay from another tab
    // or wallet must be picked up without a reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digest, wallet.address, wallet.chainId]);

  // Restore the last broadcast for this invoice from this browser, so a
  // fresh load still shows the tx hash (N-5). Nothing on chain is read
  // here — this is only what this browser broadcast before.
  useEffect(() => {
    if (!digest) {
      setLastBroadcast(null);
      return;
    }
    setLastBroadcast(readLastBroadcast(digest));
  }, [digest]);

  function saveBroadcast(next: LastBroadcast) {
    if (!digest) return;
    setLastBroadcast(next);
    try {
      localStorage.setItem(broadcastKey(digest), JSON.stringify(next));
    } catch {
      // Private mode / storage full: the hash is still shown this load.
    }
  }

  const keyGood = keyStatus.registered && keyStatus.algorithmId === 1 && keyStatus.possessionProven === true && keyStatus.pubkeyBytes === ML_DSA_87_PUBKEY_BYTES;
  // A failed READ must never be reported as "no registered key" — that is
  // a false negative (the merchant IS registered; the RPC just did not
  // answer). Surface the read failure honestly instead.
  const keyProblem = !keyStatus.pending && !keyGood
    ? keyStatus.error
      ? `key status could not be read from the chain — ${keyStatus.error}`
      : !keyStatus.registered
        ? 'merchant has no registered PQ key'
        : keyStatus.algorithmId !== 1
          ? 'merchant key is not ML-DSA-87'
          : keyStatus.possessionProven !== true
            ? 'merchant key has no proof of possession'
            : keyStatus.pubkeyBytes !== ML_DSA_87_PUBKEY_BYTES
              ? 'merchant key length is not 2592'
              : 'key status unknown'
    : null;
  const expired = body !== null && blockNow !== null && blockNow >= body.expiryBlock;

  async function pay() {
    if (!shownBody || !digest) return;
    if (source.kind === 'legacy') return; // unreachable: no pay button for legacy
    setWalletError(null);
    setResult(null);

    // Local gates that need no gas: digest already verified against the QR
    // at parse time; now the merchant key and the signature presence.
    if (sigState !== 'ready' || !signature) {
      setResult({ kind: 'refused', text: 'Not sent: no signature was found for this invoice. The merchant must publish the signature at the invoice URL before anyone can pay it — if it was published before, the invoice server may have restarted and lost it (its store is a file on an ephemeral disk); ask the merchant to sign and publish it again.' });
      return;
    }
    if (keyStatus.pending) {
      setResult({ kind: 'refused', text: 'Not sent: the merchant key status has not loaded yet. Wait a moment and try again.' });
      return;
    }
    if (!keyGood) {
      setResult({ kind: 'refused', text: `Not sent: the merchant key fails the on-chain check — ${keyProblem}. The checkout contract would revert before any transfer.` });
      return;
    }
    if (expired) {
      setResult({ kind: 'refused', text: `Not sent: this invoice expired at block ${shownBody.expiryBlock} (chain is at ${blockNow}). The checkout contract would revert with "invoice expired".` });
      return;
    }
    // Already paid on chain (re-read on load — never trust the first paint).
    // The tampered view is exempt: its digest differs, so its paid[] slot
    // is false and the refusal it demonstrates is the signature check.
    if (paidOnChain === true && !tampered) {
      setResult({ kind: 'refused', text: 'Not sent: this invoice is already paid on chain — paid() is true for its digest. Nothing was broadcast, so no gas was spent.' });
      return;
    }
    // The live on-chain check already said the signature does not verify
    // — paying would revert with BadMerchantSignature. (The tamper lab
    // bypasses this on purpose: it wants the real failing tx hash.)
    if (verifyState?.state === 'invalid' && !tampered) {
      setResult({ kind: 'refused', text: 'Not sent: the signature does not verify on chain (Checkout.verify returned valid=false). The checkout contract would revert with BadMerchantSignature — no gas was spent.' });
      return;
    }

    // Resolve the payer before the review, so the review names it.
    // Priority: the connected wallet (QoreX via EIP-6963, or a general
    // wallet); otherwise — only after the user confirms the review — a
    // fresh connect attempt. There is no in-browser wallet on this page:
    // no seed is ever typed into or generated by this site (H1), so the
    // only payer is a real wallet the user connects.
    let provider = wallet.provider;
    let isQoreX = wallet.isQoreX;
    let payerLabel = wallet.address ? `${wallet.walletName} ${shortAddr(wallet.address)}` : 'No wallet yet — you will be asked to connect';

    const ok = await requestReview({
      title: 'Check before you pay',
      rows: [
        ['Payee', shortAddr(shownBody.payee)],
        ['Amount', `${fromWei(BigInt(shownBody.amount))} QOR (testnet)`],
        ['Merchant', shortAddr(shownBody.merchant)],
        ['Merchant key', keyGood ? 'registered · ML-DSA-87 · PoP-proven on chain' : `check failed — ${keyProblem}`],
        ['Signature', 'fetched for this invoice (4,627 bytes)'],
        ['Digest', shortHash(tampered ? shownDigest! : digest)],
        ['Payer', payerLabel],
        // D2b (1 Dec 2026 walkthrough): a fresh QoreX-only payer connects
        // fine and then hits "QoreX refused: only accounts imported from
        // MetaMask (coin type 60) can send" at Confirm — QoreX sends on
        // the EVM lane only from a MetaMask-imported coin-60 account. Say
        // so BEFORE the user confirms, not only in the refusal after it.
        ['Wallet note', 'QoreX sends on the EVM lane only from a coin-60 account imported from MetaMask. An EVM account created inside QoreX connects but cannot send — import the same phrase into MetaMask first, or pay from MetaMask.'],
        ...(tampered ? [['Warning', 'PAYEE SWAPPED — this broadcast WILL revert on chain and still cost gas. That is the point: the refusal happens on chain, with a real failing tx hash.']] as [string, string][] : []),
      ],
      raw: buildCanonicalMessage(shownBody),
      confirmLabel: tampered ? 'Broadcast anyway — it will revert' : 'Confirm and pay',
    });
    if (!ok) return;

    if (!CONTRACT_DEPLOYED) {
      setResult({ kind: 'refused', text: 'Not sent: the checkout contract is not deployed yet, so there is no on-chain call to make.' });
      return;
    }
    setBusy(true);
    try {
      if (!provider) {
        const connected = await wallet.connect();
        if (connected) { provider = connected.provider; isQoreX = connected.isQoreX; }
      }
      const invoiceJson = encodeCanonicalInvoiceBody(shownBody);
      const out = await broadcastPay({
        invoiceJson,
        signatureHex: signature,
        valueWei: BigInt(shownBody.amount),
        digest: tampered ? shownDigest! : digest,
        broadcastEvenIfReverting: tampered,
        provider: provider ?? undefined,
        isQoreX,
        // N-5: show + persist the hash the moment the wallet broadcasts,
        // instead of only after the receipt arrives.
        onHash: (hash) => saveBroadcast({ txHash: hash, status: 'pending', blockNumber: null, revertReason: null, tampered, at: new Date().toISOString() }),
      });
      localStorage.setItem('tm-tried-demo', '1');
      if (out.status === 1) {
        const paidOnChainNow = await fetchPaidOnChain(digest);
        if (paidOnChainNow) setPaidOnChain(true);
        saveBroadcast({ txHash: out.hash, status: 'paid', blockNumber: out.blockNumber, revertReason: null, tampered, at: new Date().toISOString() });
        setResult({
          kind: 'paid',
          text: `Paid on chain — Paid event emitted for invoice ${shortHash(digest)}${paidOnChainNow ? '; paid() confirmed on chain' : ''} (block ${out.blockNumber}). The merchant received ${fromWei(BigInt(shownBody.amount))} QOR (testnet).`,
          txHash: out.hash,
        });
      } else if (out.status === 0) {
        saveBroadcast({ txHash: out.hash, status: 'reverted', blockNumber: out.blockNumber, revertReason: out.revertReason, tampered, at: new Date().toISOString() });
        setResult({
          kind: 'refused',
          text: `Refused on chain — the transaction was mined and reverted: ${out.revertReason ?? 'unknown reason'} (block ${out.blockNumber}). No funds moved.`,
          txHash: out.hash,
        });
      } else {
        saveBroadcast({ txHash: out.hash, status: 'unknown', blockNumber: null, revertReason: null, tampered, at: new Date().toISOString() });
        setResult({
          kind: 'refused',
          text: 'Sent, but no receipt arrived within 3 minutes. The transaction may still confirm — check the explorer link before retrying.',
          txHash: out.hash,
        });
      }
    } catch (e) {
      const err = e as Error & { revertReason?: string };
      if (err.revertReason) {
        // Preflight refusal: the chain would revert, so nothing was sent.
        // An "already paid" refusal also updates the live paid state, so
        // the receipt stops saying Unpaid.
        if (/already paid/i.test(err.revertReason)) setPaidOnChain(true);
        setResult({ kind: 'refused', text: `Refused — ${err.revertReason}. Nothing was broadcast, so no gas was spent.` });
      } else {
        setWalletError(err instanceof Error ? err.message : 'Payment failed.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (source.kind === 'invalid') {
    return (
      <div className="tm-page" data-testid="pay-page">
        <h1>Invoice not found</h1>
        <p className="tm-notice" role="alert">{source.reason}</p>
        <Link className="tm-btn tm-btn--primary" to="/app"><span>Create an invoice</span></Link>
      </div>
    );
  }

  if (source.kind === 'legacy') {
    return (
      <div className="tm-page" data-testid="pay-page">
        <h1>Pay this invoice</h1>
        <p className="tm-notice" role="alert">This is a legacy pay link: it carries the invoice body but no order id and no digest, so the checkout contract cannot verify it (it needs keccak256(orderId) == orderIdHash). Ask the merchant for a fresh QR/link — the signed invoice URL carries the digest and the order id.</p>
        <Link className="tm-btn tm-btn--primary" to="/app"><span>Create an invoice</span></Link>
      </div>
    );
  }

  const displayBody = toLegacyBody(shownBody!);
  const payUrl = source.kind === 'demo'
    ? `${location.origin}/pay/demo`
    : encodePayLink(source.qr);
  // The receipt shows the live chain state, not the last attempt: a paid
  // invoice reads Paid on a fresh load, before anyone presses Pay.
  // D25: "Refused" means a transaction was mined and reverted. A preflight
  // refusal — no signature, bad key, expired, already paid — broadcasts
  // nothing and spends no gas, so it reads "Not sent" instead.
  const receiptStatus = result?.kind === 'paid' || paidOnChain === true
    ? 'Paid'
    : result?.kind === 'refused'
      ? (result.txHash ? 'Refused' : 'Not sent')
      : 'Unpaid';
  // A paid invoice cannot be paid again — except the tampered view, whose
  // digest is different and whose revert is the demo.
  const payDisabled = busy || (paidOnChain === true && !tampered);
  return (
    <div className="tm-page" data-testid="pay-page">
      <h1>Pay this invoice</h1>
      <p className="tm-lead">Check every row before you pay. If any row is wrong, do not pay.</p>
      <div className="tm-pay__grid">
        <div>
          <InvoiceReceipt body={displayBody} status={receiptStatus} />
          {source.kind === 'demo' && <p className="tm-pay__demo-note">Demo fixture: merchant and payee are the same address — a self-pay test invoice. A real invoice pays a different address.</p>}
          <FactList
            title="Verification"
            rows={[
              {
                label: 'Digest',
                value: (<><span className="tm-mono">{shortHash(digest!)}</span> — recomputed from the received body, matched to the QR.</>),
                chip: { text: 'Matched', tone: 'ok' },
              },
              {
                label: 'Paid on chain',
                testId: 'paid-state',
                value: paidOnChain === null
                  ? 'Reading paid() from the chain…'
                  : paidOnChain
                    ? 'Yes — paid() is true for this invoice digest, so it cannot be paid again.'
                    : 'No — paid() is false for this invoice digest.',
                chip: paidOnChain === null
                  ? { text: 'Checking', tone: 'muted' }
                  : paidOnChain
                    ? { text: 'Paid', tone: 'ok' }
                    : { text: 'Unpaid', tone: 'muted' },
              },
              {
                label: 'Merchant PQ key',
                value: keyStatus.pending
                  ? 'Loading from the chain…'
                  : keyStatus.error
                    ? `Could not be read from the chain — ${keyStatus.error}. Pay stays blocked until the chain answers.`
                    : keyGood
                      ? 'Registered on chain · ML-DSA-87 · PoP-proven.'
                      : `${keyProblem}.`,
                chip: keyStatus.pending
                  ? { text: 'Checking', tone: 'muted' }
                  : keyGood
                    ? { text: 'Live', tone: 'live' }
                    : { text: 'Failed', tone: 'bad' },
              },
              {
                label: 'Merchant shop name',
                value: merchantRecord === null
                  ? 'Loading from the chain…'
                  : merchantRecord.state === 'found'
                    ? <>“{merchantRecord.name}” — payout <span className="tm-mono">{shortAddr(merchantRecord.payout!)}</span></>
                    : merchantRecord.state === 'not-registered'
                      ? 'No shop name registered for this merchant. The registry holds names only — the invoice still verifies by the merchant key above.'
                      : `Registry read unavailable — ${merchantRecord.note}`,
                chip: merchantRecord === null
                  ? { text: 'Checking', tone: 'muted' }
                  : merchantRecord.state === 'found'
                    ? { text: 'Live', tone: 'live' }
                    : merchantRecord.state === 'not-registered'
                      ? { text: 'Name not registered', tone: 'muted' }
                      : { text: 'Unavailable', tone: 'warn' },
              },
              {
                label: 'Signature',
                value: sigState === 'ready'
                  ? 'Fetched · 4,627 bytes.'
                  : sigState === 'missing'
                    ? 'Not found for this invoice.'
                    : 'Loading…',
                chip: sigState === 'ready'
                  ? { text: 'Fetched', tone: 'recorded' }
                  : sigState === 'missing'
                    ? { text: 'Missing', tone: 'bad' }
                    : { text: 'Checking', tone: 'muted' },
              },
              {
                label: 'On-chain check',
                value: sigState !== 'ready'
                  ? 'Waiting for the signature…'
                  : verifyState === null
                    ? 'Checking the signature on chain…'
                    : verifyState.state === 'verified'
                      ? 'Signature verified on chain — Checkout.verify returned valid=true.'
                      : verifyState.state === 'invalid'
                        ? 'Signature does NOT verify on chain (valid=false) — do not pay; pay() would revert with BadMerchantSignature.'
                        : `On-chain verification unavailable — ${verifyState.note}`,
                chip: sigState !== 'ready' || verifyState === null
                  ? { text: 'Checking', tone: 'muted' }
                  : verifyState.state === 'verified'
                    ? { text: 'Verified', tone: 'ok' }
                    : verifyState.state === 'invalid'
                      ? { text: 'Failed', tone: 'bad' }
                      : { text: 'Unavailable', tone: 'warn' },
              },
            ]}
          />
          {expired && <p className="tm-notice" role="alert">This invoice expired at block {body!.expiryBlock} (chain is at {blockNow}).</p>}
          {result && (
            <p className={`tm-notice ${result.kind === 'refused' ? 'tm-notice--bad' : ''}`} role="alert">
              {result.text}
              {result.txHash && (
                <> Tx: <a className="tm-mono tm-break" href={explorerTx(result.txHash)} target="_blank" rel="noreferrer">{result.txHash}</a></>
              )}
            </p>
          )}
          {lastBroadcast && (
            <p className="tm-notice" data-testid="last-broadcast">
              Last broadcast from this browser{lastBroadcast.tampered ? ' (tampered attempt)' : ''}: {lastBroadcast.status === 'pending' ? <>sent — waiting for a receipt…</> : lastBroadcast.status === 'paid' ? <>paid on chain</> : lastBroadcast.status === 'reverted' ? <>reverted on chain{lastBroadcast.revertReason ? ` — ${lastBroadcast.revertReason}` : ''}</> : <>sent — no receipt arrived within 3 minutes</>}{lastBroadcast.blockNumber !== null && <> (block {lastBroadcast.blockNumber})</>}. Tx: <a className="tm-mono tm-break" href={explorerTx(lastBroadcast.txHash)} target="_blank" rel="noreferrer">{lastBroadcast.txHash}</a>
            </p>
          )}
          {walletError && <p className="tm-notice" role="alert">{walletError}</p>}
        </div>
        <div>
          <div className="tm-pay__qr">
            <QrCode value={payUrl} scale={2} />
            <p className="tm-pay__qr-cap">Scan to open this invoice — the QR carries the invoice body only, never the signature.</p>
          </div>
          <div className="tm-pay__actions">
            <WalletConnect variant="full" />
            <button className="tm-btn tm-btn--primary" data-testid="pay-button" disabled={payDisabled} onClick={() => void pay()}><span>{busy ? 'Waiting for the chain…' : paidOnChain === true && !tampered ? 'Already paid on chain' : `Pay ${fromWei(BigInt(shownBody!.amount))} QOR`}</span></button>
            <button
              className="tm-btn tm-btn--danger"
              data-testid="demo-malware-button"
              onClick={() => { setTampered(!tampered); localStorage.setItem('tm-tried-demo', '1'); setResult(null); }}
              aria-pressed={tampered}
            >
              <span>{tampered ? 'DEMO: restore real payee' : 'DEMO malware: swap the payee'}</span>
            </button>
            <p className="tm-pay__demo-note">Demo only: rewrites the payee on this page. Paying with the swapped payee broadcasts a transaction that reverts on chain with BadMerchantSignature — the contract refuses it, so no funds move. The failing tx hash is shown here in full, with an explorer link.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

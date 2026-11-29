// Minimal Cosmos-lane helpers for QoreChain Diana (testnet only).
// Uses ONLY @qorechain/qoresign + @qorechain/pqc + ethers + node built-ins.
// No @qorechain/sdk: all protobuf here is hand-rolled (varint + length-delimited).
// NEVER logs secrets. Secrets are passed in as arguments, never written to logs.
import * as qs from '@qorechain/qoresign';
import { broadcastTx } from '@qorechain/qoresign/network';

export const REST = 'https://api-testnet.qore.host';
export const EVM_RPC = 'https://evm-testnet.qore.host';
export const CHAIN_ID = 'qorechain-diana';

// ---- minimal protobuf writer ----
export function varint(n) {
  let v = BigInt(n);
  const out = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return new Uint8Array(out);
}
export function tag(field, wire) { return varint((BigInt(field) << 3n) | BigInt(wire)); }
export function concat(...parts) {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
export function bytesField(field, bytes) {
  return concat(tag(field, 2), varint(bytes.length), bytes);
}
export function stringField(field, s) {
  return bytesField(field, new TextEncoder().encode(s));
}
export function varintField(field, n) {
  return concat(tag(field, 0), varint(n));
}
export function anyEncode(typeUrl, value) {
  return concat(stringField(1, typeUrl), bytesField(2, value));
}
export function coinEncode(denom, amount) {
  return concat(stringField(1, denom), stringField(2, String(amount)));
}
export function msgSendEncode(from, to, amountUqor) {
  return concat(
    stringField(1, from),
    stringField(2, to),
    bytesField(3, coinEncode('uqor', amountUqor)),
  );
}
export function msgOpenEvmWindowEncode({ sender, blocks, maxTxs, maxValue, nativeOnly = false, allowedTargets = [] }) {
  const parts = [
    stringField(1, sender),
    varintField(2, blocks),
    varintField(3, maxTxs),
    stringField(4, String(maxValue)),
  ];
  if (nativeOnly) parts.push(varintField(5, 1));
  for (const t of allowedTargets) parts.push(stringField(6, t));
  return concat(...parts);
}
export function txBodyEncode(messages, memo = '') {
  // messages: [{typeUrl, value}]
  const parts = messages.map((m) => bytesField(1, anyEncode(m.typeUrl, m.value)));
  if (memo) parts.push(stringField(2, memo));
  return concat(...parts);
}
export function authInfoEncode({ pubkeyAny, sequence, gasLimit, feeUqor }) {
  // SignerInfo: 1 pubkey Any, 2 mode_info (ModeInfo{1: Single{1: mode=1}}), 3 sequence
  const single = varintField(1, 1); // Single{mode: SIGN_MODE_DIRECT=1} (raw message content)
  const modeInfo = bytesField(1, single);
  const signerInfo = concat(
    bytesField(1, pubkeyAny),
    bytesField(2, modeInfo),
    varintField(3, sequence),
  );
  const fee = concat(bytesField(1, coinEncode('uqor', feeUqor)), varintField(2, gasLimit));
  return concat(bytesField(1, signerInfo), bytesField(2, fee));
}
export function ethSecp256k1PubkeyAny(compressedPubkey) {
  // /cosmos.evm.crypto.v1.ethsecp256k1.PubKey { bytes key = 1; }
  const value = bytesField(1, compressedPubkey);
  return anyEncode('/cosmos.evm.crypto.v1.ethsecp256k1.PubKey', value);
}

// ---- REST ----
export async function getAccount(bech32) {
  const r = await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${bech32}`);
  if (!r.ok) throw new Error(`account query ${r.status}`);
  const j = await r.json();
  const a = j.account;
  return { accountNumber: BigInt(a.account_number), sequence: BigInt(a.sequence), pubkeyType: a.pub_key?.['@type'] ?? null, pubkeyB64: a.pub_key?.key ?? null };
}
export async function getBalances(bech32) {
  const r = await fetch(`${REST}/cosmos/bank/v1beta1/balances/${bech32}`);
  if (!r.ok) throw new Error(`balances query ${r.status}`);
  return (await r.json()).balances;
}
export async function waitTx(txhash, { tries = 40, delayMs = 1500 } = {}) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(`${REST}/cosmos/tx/v1beta1/txs/${txhash}`);
    if (r.ok) {
      const j = await r.json();
      const txr = j.tx_response;
      return { code: txr.code, codespace: txr.codespace, log: (txr.raw_log || '').slice(0, 500), gasUsed: txr.gas_used, height: txr.height };
    }
    await new Promise((res) => setTimeout(res, delayMs));
  }
  throw new Error(`tx ${txhash} not indexed after ${tries} tries`);
}

// ---- build + sign + broadcast one Cosmos tx ----
// signer: { mnemonic, bech32, classicalKey (qoresign ClassicalKey), pqKey? (qoresign PqKeyPair) }
// msg: { typeUrl, value } ; mode: 'hybrid' | 'classicalOnly'
export async function sendCosmosTx({ signer, msg, gasLimit, feeUqor, memo = '' }) {
  const acct = await getAccount(signer.bech32);
  const ck = signer.classicalKey ?? signer.classical; // both shapes accepted
  const bodyBytes = txBodyEncode([msg], memo);
  const pubkeyAny = ethSecp256k1PubkeyAny(ck.publicKey);
  const authInfoBytes = authInfoEncode({
    pubkeyAny,
    sequence: acct.sequence,
    gasLimit,
    feeUqor,
  });
  const signed = qs.signHybrid({
    chainId: CHAIN_ID,
    accountNumber: acct.accountNumber,
    bodyBytes,
    authInfoBytes,
    classicalKey: { type: ck.type, privateKey: ck.privateKey },
    pqKey: signer.pqKey ? { secretKey: signer.pqKey.secretKey, publicKey: signer.pqKey.publicKey } : undefined,
    mode: signer.pqKey ? 'hybrid' : 'classicalOnly',
    signBytesVersion: 'v2',
  });
  const res = await broadcastTx({ rest: REST, txBytes: signed.txBytes });
  return { ...res, accountNumber: acct.accountNumber.toString(), sequence: acct.sequence.toString() };
}

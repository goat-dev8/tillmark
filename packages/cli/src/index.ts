#!/usr/bin/env node
/**
 * tillmark — merchant signer CLI.
 *
 *   tillmark keygen --out <file>                 generate an ML-DSA-87 merchant key (0600)
 *   tillmark status <0x-address>                 pqcKeyStatus (eth_call) + REST PoP + window + grants
 *   tillmark sign-invoice --merchant-key <file> …  sign an invoice locally, print body + signature
 *   tillmark publish-invoice --invoice <file> --server <url>
 *                                                  publish a signed invoice envelope (body +
 *                                                  signature, e.g. copied from the merchant page)
 *                                                  to the invoice server
 *   tillmark verify-invoice --invoice <file> …     verify an invoice signature against a key
 *   tillmark sign-registration --merchant-key <file> --name <shop> --payout <0x..>
 *                                                  sign the merchant-registration data
 *                                                  (Pattern A: QoreX signArbitrary equivalent)
 *
 * The web app NEVER holds a merchant secret — this CLI is the signing path.
 * Signatures are over the QoreX signArbitrary PREFIXED bytes
 * ("qorechain-msg-v1|qorechain-diana|" + data): that is what the contract
 * verifies with pqcVerify. A signature over the raw data does NOT verify
 * (see docs/REDEPLOY_AND_RELAYER.md).
 * The secret key never appears in stdout, logs, or any file this CLI writes
 * except the 0600 key file itself. Testnet only (qorechain-diana, EVM 9800).
 * Testnet QOR is not money.
 */
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { mldsa87 } from "@qorechain/pqc";
import { fetchEvmWindow, fetchPqKeyStatus } from "@qorechain/qoresign/network";
import { hexToBytes, isAddress, toHex } from "viem";
import {
  buildInvoiceMessage,
  buildMerchantRegistrationData,
  buildQrPayload,
  encodeQrPayload,
  invoiceBodySchema,
  invoiceDigest,
  invoiceSignedMessage,
  invoiceSignedMessageBytes,
  merchantRegistrationSignedBytes,
  merchantRegistrationSignedMessage,
  orderIdHash,
  qorToUqor,
  uqorToWei,
  validateInvoiceBody,
  CHAIN_ID,
  EVM_RPC_URL,
  REST_URL,
  ML_DSA_87_SIGNATURE_LENGTH,
} from "@tillmark/shared";
import { generateKeyFile, loadKeyFile } from "./keyfile.js";
import { nonceAlreadyUsed, recordNonce } from "./nonces.js";
import {
  evmAddressToBech32,
  getBlockNumber,
  readKeyStatusOnChain,
  restGet,
} from "./rpc.js";

type Args = Record<string, string | boolean>;

function parseArgs(argv: string[]): Args {
  const args: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else if (!("_" in args)) {
      args._ = a;
    } else {
      args[`_${i}`] = a;
    }
  }
  return args;
}

function req(args: Args, name: string): string {
  const v = args[name];
  if (typeof v !== "string" || v === "") throw new Error(`missing required --${name}`);
  return v;
}

function fail(msg: string): never {
  console.error(`tillmark: error: ${msg}`);
  process.exit(1);
}

function printJson(obj: unknown): void {
  console.log(JSON.stringify(obj, null, 2));
}

function usage(): void {
  console.log(`tillmark — merchant signer CLI (testnet only, qorechain-diana / EVM 9800)

Usage:
  tillmark keygen --out <file> [--force]
      Generate a fresh ML-DSA-87 merchant keypair. File is written mode 0600.
      Only the public key is printed; the secret never leaves the file.

  tillmark status <0x-address> [--json]
      Show the merchant's on-chain PQ key status: pqcKeyStatus via eth_call,
      REST possession_proven, open EVM window, authz grants, current block.

  tillmark sign-invoice --merchant-key <file> --contract <0x..> --merchant <0x..>
      --payee <0x..> --amount <wei> | --amount-uqor <n> | --amount-qor <n>
      --order-id <id> (--expiry-block <n> | --expiry-in-blocks <n>)
      [--nonce <n>] [--denom uqor] [--server <url>] [--out <file>] [--no-registration-check]
      Build the canonical message, sign it locally, print the invoice body +
      signature + QR payload. Refuses a reused nonce and a key whose public
      key is not the one registered for the merchant (unless --no-registration-check).

  tillmark verify-invoice --invoice <envelope.json> [--pubkey <0x..> | --merchant <0x..>]
      Verify an invoice signature against the merchant's ML-DSA-87 key
      (explicit pubkey, or fetched from the chain for --merchant).
      Verifies the PREFIXED signed bytes, like the contract.

  tillmark publish-invoice --invoice <envelope.json> --server <url>
      Publish an already-signed invoice envelope (body + signature) to
      the invoice server: POSTs { body, signature } to <url>/invoices
      and prints the returned short URL. This is the command the
      merchant page shows when it signed an invoice with QoreX but has
      no invoice server configured — the page's "Copy invoice envelope"
      button writes exactly this file. The signature is NOT re-made
      here, so the key file is never needed.

  tillmark sign-registration --merchant-key <file> --name <shop> --payout <0x..>
      [--server <url>] [--out <file>]
      Sign the merchant-registration data
      ("tillmark:merchant|<name>|<payout>") with the key file — the exact
      bytes QoreX signArbitrary would sign (prefixed). Prints the data,
      the signature and the relayer submission. With --server, POSTs it to
      the invoice server's relayer endpoint (/api/merchant/register) and
      prints the registration tx hash. The key file's public key must be
      the key registered for --merchant (checked on chain unless
      --no-registration-check); pass --merchant explicitly when the key
      file's merchant address differs from the payout.
      PROBE-GATED in the web app until the live QoreX signArbitrary probe
      passes — this CLI is the working signing path today.

Testnet QOR is not money.`);
}

/* ------------------------------------------------------------------ */
/* keygen                                                              */
/* ------------------------------------------------------------------ */
async function cmdKeygen(args: Args): Promise<void> {
  const out = req(args, "out");
  const file = generateKeyFile(out, args.force === true);
  printJson({
    keyFile: out,
    algorithm: "ml-dsa-87",
    publicKey: file.publicKey,
    note: "Secret key saved to the key file (mode 0600) and never printed.",
  });
}

/* ------------------------------------------------------------------ */
/* status                                                              */
/* ------------------------------------------------------------------ */
async function cmdStatus(args: Args): Promise<void> {
  const address = String(args._ ?? "");
  if (!isAddress(address)) fail(`not an EVM address: ${address}`);
  const lower = address.toLowerCase();
  const bech32Addr = evmAddressToBech32(lower);

  const [onChain, rest, window, block] = await Promise.allSettled([
    readKeyStatusOnChain(lower),
    fetchPqKeyStatus({ rest: REST_URL, address: bech32Addr }),
    fetchEvmWindow({ rest: REST_URL, address: bech32Addr }),
    getBlockNumber(),
  ]);

  const onChainStatus = onChain.status === "fulfilled" ? onChain.value : null;
  const restStatus = rest.status === "fulfilled" ? rest.value : null;
  const evmWindow = window.status === "fulfilled" ? window.value : null;
  const currentBlock = block.status === "fulfilled" ? block.value : null;

  let grants: unknown = null;
  let grantsError: string | null = null;
  try {
    const g = await restGet(`/cosmos/authz/v1beta1/grants/granter/${bech32Addr}`);
    grants = (g as { grants?: unknown[] } | null)?.grants ?? [];
  } catch (e) {
    grantsError = e instanceof Error ? e.message : String(e);
  }

  const out = {
    address: lower,
    bech32: bech32Addr,
    currentBlock,
    onChain: onChainStatus
      ? {
          source: `eth_call pqcKeyStatus @ 0x…0a02 (${EVM_RPC_URL})`,
          registered: onChainStatus.registered,
          algorithmId: onChainStatus.algorithmId,
          possessionProven: onChainStatus.possessionProven,
          pubkeyBytes: onChainStatus.pubkey === "0x" ? 0 : (onChainStatus.pubkey.length - 2) / 2,
          pubkey: onChainStatus.pubkey,
        }
      : { error: "precompile returned no data (not active?) or eth_call failed" },
    rest:
      rest.status === "fulfilled"
        ? {
            source: `GET ${REST_URL}/qorechain/pqc/v1/account/${bech32Addr}`,
            registered: restStatus?.registered ?? false,
            algorithmId: restStatus?.algorithmId,
            keyType: restStatus?.keyType,
            possessionProven: restStatus?.possessionProven ?? false,
            pubkeyBytes: restStatus?.publicKey ? restStatus.publicKey.length : 0,
          }
        : { error: `REST key status failed: ${rest.reason}` },
    evmWindow: evmWindow
      ? {
          found: evmWindow.found,
          live: evmWindow.live,
          remainingBlocks: evmWindow.remainingBlocks?.toString(),
          remainingTxs: evmWindow.remainingTxs?.toString(),
          allowedTargets: evmWindow.allowedTargets,
        }
      : { error: `REST EVM window failed: ${window.status === "rejected" ? window.reason : "unknown"}` },
    grants: grantsError ? { error: grantsError } : grants,
    readyToReceive:
      (onChainStatus?.registered ?? false) &&
      (onChainStatus?.possessionProven ?? false) &&
      (restStatus?.possessionProven ?? false),
  };
  if (args.json) {
    printJson(out);
    return;
  }
  console.log(`Merchant ${lower} (${bech32Addr})`);
  console.log(`  current block: ${currentBlock ?? "unknown"}`);
  if (onChainStatus) {
    console.log(`  on-chain pqcKeyStatus: registered=${onChainStatus.registered} algorithmId=${onChainStatus.algorithmId} possessionProven=${onChainStatus.possessionProven} pubkeyBytes=${out.onChain && "pubkeyBytes" in out.onChain ? out.onChain.pubkeyBytes : "?"}`);
  } else {
    console.log(`  on-chain pqcKeyStatus: unavailable`);
  }
  if (restStatus) {
    console.log(`  REST key status: registered=${restStatus.registered} keyType=${restStatus.keyType} possessionProven=${restStatus.possessionProven}`);
  } else {
    console.log(`  REST key status: unavailable (${rest.status === "rejected" ? rest.reason : "?"})`);
  }
  if (evmWindow) {
    console.log(`  EVM window: found=${evmWindow.found} live=${evmWindow.live} remainingBlocks=${evmWindow.remainingBlocks} remainingTxs=${evmWindow.remainingTxs}`);
    if (evmWindow.allowedTargets.length) console.log(`    allowed targets: ${evmWindow.allowedTargets.join(", ")}`);
  }
  console.log(`  authz grants: ${Array.isArray(grants) ? grants.length : grantsError ?? "unknown"}`);
  console.log(`  ready to receive signed invoices: ${out.readyToReceive ? "YES (registered + PoP proven)" : "NO"}`);
}

/* ------------------------------------------------------------------ */
/* sign-invoice                                                        */
/* ------------------------------------------------------------------ */
async function cmdSignInvoice(args: Args): Promise<void> {
  const keyPath = req(args, "merchant-key");
  const key = loadKeyFile(keyPath);
  const contract = req(args, "contract").toLowerCase();
  const merchant = req(args, "merchant").toLowerCase();
  const payee = req(args, "payee").toLowerCase();
  for (const [name, addr] of [["contract", contract], ["merchant", merchant], ["payee", payee]] as const) {
    if (!isAddress(addr)) fail(`--${name} is not an EVM address: ${addr}`);
  }
  const orderId = req(args, "order-id");
  const denom = typeof args.denom === "string" ? args.denom : "uqor";

  let amountWei: bigint;
  if (typeof args.amount === "string") {
    if (!/^(0|[1-9][0-9]*)$/.test(args.amount)) fail("--amount must be a decimal wei string");
    amountWei = BigInt(args.amount);
  } else if (typeof args["amount-uqor"] === "string") {
    amountWei = uqorToWei(BigInt(args["amount-uqor"]));
  } else if (typeof args["amount-qor"] === "string") {
    amountWei = uqorToWei(qorToUqor(args["amount-qor"]));
  } else {
    fail("one of --amount (wei), --amount-uqor or --amount-qor is required");
  }
  if (amountWei <= 0n) fail("amount must be > 0");

  let expiryBlock: number;
  if (typeof args["expiry-block"] === "string") {
    expiryBlock = Number.parseInt(args["expiry-block"], 10);
  } else if (typeof args["expiry-in-blocks"] === "string") {
    const current = await getBlockNumber();
    expiryBlock = current + Number.parseInt(args["expiry-in-blocks"], 10);
  } else {
    fail("one of --expiry-block or --expiry-in-blocks is required");
  }
  if (!Number.isInteger(expiryBlock) || expiryBlock <= 0) fail("expiry block must be a positive integer");

  const nonce =
    typeof args.nonce === "string" ? args.nonce : BigInt("0x" + randomBytes(8).toString("hex")).toString();
  if (!/^(0|[1-9][0-9]*)$/.test(nonce)) fail("--nonce must be a decimal string");

  if (nonceAlreadyUsed(merchant, nonce)) {
    fail(`nonce ${nonce} was already used for merchant ${merchant} by this CLI — refusing to re-sign (replay protection)`);
  }

  // Registration check: the key file's pubkey must be the key registered for
  // the merchant. Warn-and-continue when the network cannot be reached
  // (offline signing must still work); refuse on a definite mismatch.
  if (args["no-registration-check"] !== true) {
    try {
      const bech32Addr = evmAddressToBech32(merchant);
      const status = await fetchPqKeyStatus({ rest: REST_URL, address: bech32Addr });
      const registeredHex = status.publicKey ? toHex(status.publicKey).toLowerCase() : "";
      if (!status.registered) {
        console.error(`tillmark: warning: merchant ${merchant} has no PQ key registered on chain (registration check skipped by necessity — invoice may be rejected)`);
      } else if (registeredHex !== key.publicKeyHex) {
        fail(`key file public key does not match the key registered for merchant ${merchant} on chain — refusing to sign`);
      } else if (!status.possessionProven) {
        console.error(`tillmark: warning: merchant key is registered WITHOUT proof of possession — the checkout contract requires possessionProven=true`);
      }
    } catch (e) {
      if (e instanceof Error && e.message.includes("refusing")) throw e;
      console.error(`tillmark: warning: registration check failed (${e instanceof Error ? e.message : e}) — signing anyway`);
    }
  }

  const body = invoiceBodySchema.parse({
    version: "tillmark-invoice-v1",
    chainId: CHAIN_ID,
    contract,
    merchant,
    payee,
    amount: amountWei.toString(),
    denom,
    orderId,
    orderIdHash: orderIdHash(orderId),
    expiryBlock,
    nonce,
  });
  // Expiry against the live head (warn only when the RPC is unreachable).
  try {
    const current = await getBlockNumber();
    validateInvoiceBody(body, { currentBlock: current });
  } catch (e) {
    if (e instanceof Error && e.message.includes("expired")) throw e;
    console.error(`tillmark: warning: could not check expiry against chain head (${e instanceof Error ? e.message : e})`);
  }

  const message = buildInvoiceMessage(body);
  const signedMessage = invoiceSignedMessage(body);
  // Sign the PREFIXED bytes: that is what QoreX signArbitrary signs and
  // what the contract verifies with pqcVerify. Signing the raw message
  // would produce a signature the contract rejects (BadMerchantSignature).
  const messageBytes = invoiceSignedMessageBytes(body);
  const signature = mldsa87.sign(key.secretKey, messageBytes);
  if (signature.length !== ML_DSA_87_SIGNATURE_LENGTH) {
    fail(`internal error: signature is ${signature.length} bytes, expected ${ML_DSA_87_SIGNATURE_LENGTH}`);
  }
  // Self-check before publishing anything.
  if (!mldsa87.verify(key.publicKey, messageBytes, signature)) {
    fail("internal error: freshly made signature does not verify against the key file public key");
  }
  const digest = invoiceDigest(body);
  const id = digest.slice(2, 18);
  recordNonce(merchant, nonce);

  const envelope = {
    id,
    body,
    signature: toHex(signature),
    message,
    signedMessage,
    digest,
    createdAt: new Date().toISOString(),
  };

  let serverUrl: string | undefined;
  if (typeof args.server === "string") {
    const base = args.server.replace(/\/$/, "");
    const res = await fetch(`${base}/invoices`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body, signature: toHex(signature) }),
    });
    if (!res.ok) fail(`invoice server rejected the invoice: HTTP ${res.status} ${await res.text()}`);
    const saved = (await res.json()) as { id: string; url: string };
    serverUrl = saved.url;
    if (saved.id !== id) fail(`server returned a different id (${saved.id}) than the local digest id (${id})`);
  }

  const url = serverUrl ?? `https://tillmark.example/i/${id}`;
  const qr = buildQrPayload({ id, url, digest, body });
  const outObj = { ...envelope, url, qr: encodeQrPayload(qr) };
  if (typeof args.out === "string") {
    writeFileSync(args.out, JSON.stringify(outObj, null, 2) + "\n");
    console.error(`wrote ${args.out}`);
  }
  printJson(outObj);
}

/* ------------------------------------------------------------------ */
/* publish-invoice                                                     */
/* ------------------------------------------------------------------ */
/* Publish an already-signed envelope (body + signature) to the invoice
 * server. The merchant page signs with QoreX and offers this command
 * when no invoice server is configured (N-1, 29 Nov 2026): the page
 * keeps the signature instead of discarding it, and the merchant
 * copies the envelope and publishes it from here. The signature is
 * checked for shape and the digest is recomputed from the body before
 * anything is sent — a mismatched envelope is refused locally. */
async function cmdPublishInvoice(args: Args): Promise<void> {
  const invoicePath = req(args, "invoice");
  const server = req(args, "server").replace(/\/$/, "");
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(invoicePath, "utf8"));
  } catch (e) {
    fail(`cannot read invoice envelope ${invoicePath}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const envelope = raw as { body?: unknown; signature?: unknown; digest?: unknown; id?: unknown };
  if (!envelope.body || typeof envelope.signature !== "string") {
    fail("invoice file must be an envelope { body, signature, message?, digest? }");
  }
  const body = invoiceBodySchema.parse(envelope.body);
  const sig = hexToBytes(envelope.signature as `0x${string}`);
  if (sig.length !== ML_DSA_87_SIGNATURE_LENGTH) {
    fail(`signature is ${sig.length} bytes, expected ${ML_DSA_87_SIGNATURE_LENGTH}`);
  }
  const digest = invoiceDigest(body);
  if (typeof envelope.digest === "string" && envelope.digest.toLowerCase() !== digest.toLowerCase()) {
    fail(`envelope digest ${envelope.digest} does not match the digest recomputed from the body ${digest}`);
  }
  const res = await fetch(`${server}/invoices`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ body, signature: envelope.signature }),
  });
  if (!res.ok) fail(`invoice server rejected the invoice: HTTP ${res.status} ${await res.text()}`);
  const saved = (await res.json()) as { id?: string; url?: string; digest?: string };
  if (saved.id && saved.id !== digest.slice(2, 18)) {
    fail(`server returned a different id (${saved.id}) than the local digest id (${digest.slice(2, 18)})`);
  }
  printJson({ id: saved.id ?? digest.slice(2, 18), url: saved.url ?? null, digest });
}

/* ------------------------------------------------------------------ */
/* verify-invoice                                                      */
/* ------------------------------------------------------------------ */
async function cmdVerifyInvoice(args: Args): Promise<void> {
  const { readFileSync } = await import("node:fs");
  const invoicePath = req(args, "invoice");
  const raw: unknown = JSON.parse(readFileSync(invoicePath, "utf8"));
  const envelope = raw as { body?: unknown; signature?: string; message?: string; digest?: string; signedMessage?: string };
  if (!envelope.body || typeof envelope.signature !== "string") {
    fail("invoice file must be an envelope { body, signature, message, digest }");
  }
  const body = invoiceBodySchema.parse(envelope.body);
  const message = buildInvoiceMessage(body);
  if (envelope.message && envelope.message !== message) {
    fail("envelope message does not match the canonical message rebuilt from the body");
  }
  if (
    envelope.signedMessage &&
    envelope.signedMessage !== invoiceSignedMessage(body)
  ) {
    fail("envelope signedMessage does not match the prefixed message rebuilt from the body");
  }
  let pubkeyHex: string;
  if (typeof args.pubkey === "string") {
    pubkeyHex = args.pubkey.toLowerCase();
  } else if (typeof args.merchant === "string") {
    const status = await readKeyStatusOnChain(args.merchant.toLowerCase());
    if (!status || !status.registered) fail(`merchant ${args.merchant} has no key registered on chain`);
    pubkeyHex = status.pubkey.toLowerCase();
  } else {
    fail("one of --pubkey or --merchant is required");
  }
  const sig = hexToBytes(envelope.signature as `0x${string}`);
  if (sig.length !== ML_DSA_87_SIGNATURE_LENGTH) {
    fail(`signature is ${sig.length} bytes, expected ${ML_DSA_87_SIGNATURE_LENGTH}`);
  }
  // Verify the PREFIXED signed bytes — the same bytes the contract checks.
  // A signature over the raw message fails here, exactly as on chain.
  const valid = mldsa87.verify(
    hexToBytes(pubkeyHex as `0x${string}`),
    invoiceSignedMessageBytes(body),
    sig,
  );
  printJson({
    valid,
    digest: invoiceDigest(body),
    message,
    signedMessage: invoiceSignedMessage(body),
    merchant: body.merchant,
    payee: body.payee,
    amountWei: body.amount,
    expiryBlock: body.expiryBlock,
    nonce: body.nonce,
  });
  if (!valid) process.exitCode = 1;
}

/* ------------------------------------------------------------------ */
/* sign-registration                                                   */
/* ------------------------------------------------------------------ */
async function cmdSignRegistration(args: Args): Promise<void> {
  const keyPath = req(args, "merchant-key");
  const key = loadKeyFile(keyPath);
  const name = req(args, "name");
  const payout = req(args, "payout").toLowerCase();
  if (!isAddress(payout)) fail(`--payout is not an EVM address: ${payout}`);
  // The merchant is the key holder: the payout defaults to the merchant
  // address derived from the key file's public key only when --merchant is
  // given; otherwise the merchant is the address that holds this key on
  // chain, which the caller must pass explicitly (the key file carries no
  // EVM address). Require it — guessing would register the wrong shop.
  const merchant = req(args, "merchant").toLowerCase();
  if (!isAddress(merchant)) fail(`--merchant is not an EVM address: ${merchant}`);

  const data = buildMerchantRegistrationData(name, payout);
  const signedMessage = merchantRegistrationSignedMessage(name, payout);
  const signedBytes = merchantRegistrationSignedBytes(name, payout);

  // Registration check: the key file's pubkey must be the key registered
  // for the merchant (same check as sign-invoice).
  if (args["no-registration-check"] !== true) {
    try {
      const bech32Addr = evmAddressToBech32(merchant);
      const status = await fetchPqKeyStatus({ rest: REST_URL, address: bech32Addr });
      const registeredHex = status.publicKey ? toHex(status.publicKey).toLowerCase() : "";
      if (!status.registered) {
        console.error(`tillmark: warning: merchant ${merchant} has no PQ key registered on chain (registration check skipped by necessity — registerMerchant will revert)`);
      } else if (registeredHex !== key.publicKeyHex) {
        fail(`key file public key does not match the key registered for merchant ${merchant} on chain — refusing to sign`);
      } else if (!status.possessionProven) {
        console.error(`tillmark: warning: merchant key is registered WITHOUT proof of possession — the checkout contract requires possessionProven=true`);
      }
    } catch (e) {
      if (e instanceof Error && e.message.includes("refusing")) throw e;
      console.error(`tillmark: warning: registration check failed (${e instanceof Error ? e.message : e}) — signing anyway`);
    }
  }

  const signature = mldsa87.sign(key.secretKey, signedBytes);
  if (signature.length !== ML_DSA_87_SIGNATURE_LENGTH) {
    fail(`internal error: signature is ${signature.length} bytes, expected ${ML_DSA_87_SIGNATURE_LENGTH}`);
  }
  if (!mldsa87.verify(key.publicKey, signedBytes, signature)) {
    fail("internal error: freshly made signature does not verify against the key file public key");
  }

  const outObj: Record<string, unknown> = {
    merchant,
    name,
    payout,
    data,
    signedMessage,
    signature: toHex(signature),
    note: "Submit this signature to the relayer (it broadcasts registerMerchant from a funded account). The relayer can censor but never forge: only this key makes a valid signature.",
  };

  if (typeof args.server === "string") {
    const base = args.server.replace(/\/$/, "");
    const res = await fetch(`${base}/api/merchant/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ merchant, name, payout, signature: toHex(signature) }),
    });
    const saved = (await res.json().catch(() => ({}))) as {
      txHash?: string;
      blockNumber?: number;
      status?: number;
      error?: string;
    };
    if (!res.ok) {
      fail(`relayer rejected the registration: HTTP ${res.status} ${saved.error ?? ""}`);
    }
    outObj.relayerTxHash = saved.txHash;
    outObj.relayerBlockNumber = saved.blockNumber;
    outObj.relayerStatus = saved.status;
  }

  if (typeof args.out === "string") {
    writeFileSync(args.out, JSON.stringify(outObj, null, 2) + "\n");
    console.error(`wrote ${args.out}`);
  }
  printJson(outObj);
}

/* ------------------------------------------------------------------ */
async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  try {
    switch (cmd) {
      case "keygen":
        await cmdKeygen(args);
        break;
      case "status":
        await cmdStatus(args);
        break;
      case "sign-invoice":
        await cmdSignInvoice(args);
        break;
      case "publish-invoice":
        await cmdPublishInvoice(args);
        break;
      case "verify-invoice":
        await cmdVerifyInvoice(args);
        break;
      case "sign-registration":
        await cmdSignRegistration(args);
        break;
      case undefined:
      case "--help":
      case "-h":
      case "help":
        usage();
        break;
      default:
        fail(`unknown command: ${cmd}`);
    }
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
}

void main();

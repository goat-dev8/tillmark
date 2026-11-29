/**
 * Network + protocol constants for Tillmark.
 * Testnet ONLY: qorechain-diana, EVM chain id 9800. Testnet QOR is not money.
 */

/** EVM chain id of the QoreChain Diana testnet. */
export const CHAIN_ID = 9800;
/** Cosmos chain id of the Diana testnet. */
export const COSMOS_CHAIN_ID = "qorechain-diana";
/** EVM JSON-RPC endpoint (CORS-ok in browsers). */
export const EVM_RPC_URL = "https://evm-testnet.qore.host";
/** Cosmos REST endpoint (NO CORS in browsers — the server proxies it at /rest/*). */
export const REST_URL = "https://api-testnet.qore.host";
/** Block explorer. */
export const EXPLORER_URL = "https://explore.qore.network";

/** pqcVerify precompile: pqcVerify(bytes pk, bytes sig, bytes msg) -> bool. */
export const PQC_VERIFY_ADDRESS =
  "0x0000000000000000000000000000000000000a01" as const;
/** pqcKeyStatus precompile: pqcKeyStatus(address) -> (bool, uint8, bytes, bool). */
export const PQC_KEY_STATUS_ADDRESS =
  "0x0000000000000000000000000000000000000a02" as const;

/** ML-DSA-87 public key length in bytes. */
export const ML_DSA_87_PUBLIC_KEY_LENGTH = 2592;
/** ML-DSA-87 secret key length in bytes. */
export const ML_DSA_87_SECRET_KEY_LENGTH = 4896;
/** ML-DSA-87 signature length in bytes. */
export const ML_DSA_87_SIGNATURE_LENGTH = 4627;
/** ML-DSA-87 algorithm id as registered on chain. */
export const ML_DSA_87_ALGORITHM_ID = 1;

/** Version tag of the canonical invoice message. */
export const INVOICE_MESSAGE_VERSION = "tillmark-invoice-v1";
/**
 * Prefix QoreX signArbitrary applies to every signed message:
 * "qorechain-msg-v1|<chainId>|" for qorechain-diana. The merchant signs the
 * canonical message as `data`; the contract verifies PREFIX + data.
 * Proven contract-side (probes/signarbitrary-prefix-proof.mjs): pqcVerify
 * over the prefixed bytes is true, over the raw bytes false.
 */
export const SIGN_ARBITRARY_PREFIX = "qorechain-msg-v1|qorechain-diana|";
/** Registration data tag: "tillmark:merchant|<name>|<payout>". */
export const MERCHANT_REGISTRATION_VERSION = "tillmark:merchant";
/** Longest merchant name the registry accepts, in bytes. */
export const MAX_MERCHANT_NAME_BYTES = 64;
/** Native denom used on invoices. */
export const NATIVE_DENOM = "uqor";

/** QR capacity reference: QR version 40, error-correction L holds ~2953 bytes. */
export const QR_V40_L_CAPACITY_BYTES = 2953;

/** Block range used for eth_getLogs queries (plan §3 / round4 research). */
export const LOG_QUERY_BLOCK_RANGE = 5000;

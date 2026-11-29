// Test helper: real ML-DSA-87 fixtures for Foundry tests (via --ffi).
// Usage:
//   node test/helpers/pqc.mjs sign <msgHex>   -> {"pk":"0x...","sig":"0x..."}
//   node test/helpers/pqc.mjs keygen          -> {"pk":"0x..."}
// Each call generates a FRESH random keypair (test-only, ephemeral); the
// secret key is discarded after signing and never printed.
import * as pqc from '@qorechain/pqc';

const mode = process.argv[2];
if (mode === 'sign') {
  const msgHex = process.argv[3];
  if (!msgHex || !msgHex.startsWith('0x')) throw new Error('sign needs a 0x message');
  const msg = Buffer.from(msgHex.slice(2), 'hex');
  const kp = pqc.mldsa87.keygen();
  const sig = pqc.mldsa87.sign(kp.secretKey, msg);
  if (!pqc.mldsa87.verify(kp.publicKey, msg, sig)) throw new Error('local verify failed');
  console.log(JSON.stringify({
    pk: '0x' + Buffer.from(kp.publicKey).toString('hex'),
    sig: '0x' + Buffer.from(sig).toString('hex'),
  }));
} else if (mode === 'keygen') {
  const kp = pqc.mldsa87.keygen();
  console.log(JSON.stringify({ pk: '0x' + Buffer.from(kp.publicKey).toString('hex') }));
} else {
  throw new Error('usage: pqc.mjs <sign <msgHex>|keygen>');
}

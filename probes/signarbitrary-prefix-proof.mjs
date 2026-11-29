// Contract-side proof for the QoreX signArbitrary prefix (day-1 probe, part 0).
// Proves ON CHAIN, via the pqcVerify precompile (eth_call), that:
//   (1) ML-DSA-87 over "qorechain-msg-v1|qorechain-diana|" + data VERIFIES
//       against the merchant's PoP-registered on-chain key;
//   (2) the same signature over the RAW data does NOT verify;
//   (3) the same signature over the WRONG chainId prefix does NOT verify.
// This proves the CONTRACT side only. It does NOT prove QoreX itself applies
// this prefix — that needs a live signature from the real QoreX extension
// (day-1 probe (a), run from the user's Chrome). Secrets are never printed.
// Testnet only (qorechain-diana).
import { ethers } from 'ethers';
import fs from 'fs';
import { bech32 } from 'bech32';
import * as pqc from '@qorechain/pqc';
import * as qs from '@qorechain/qoresign';

const env = fs.readFileSync(process.env.HOME + '/workspace/user/files/env.txt', 'utf8');
const get = (k) => env.split('\n').find((l) => l.startsWith(k + '='))?.slice(k.length + 1).trim();
const merchantMnemonic = get('TILLMARK_MERCHANT_MNEMONIC');
if (!merchantMnemonic) throw new Error('no TILLMARK_MERCHANT_MNEMONIC in env.txt');

const wallet = ethers.Wallet.fromPhrase(merchantMnemonic);
const evmAddr = wallet.address.toLowerCase();
const bech = bech32.encode('qor', bech32.toWords(ethers.getBytes(evmAddr)));
const pqKey = qs.deriveCanonicalPqKey({ mnemonic: merchantMnemonic, address: bech });

const provider = new ethers.JsonRpcProvider('https://evm-testnet.qore.host');
const PQC_STATUS = '0x0000000000000000000000000000000000000a02';
const PQC_VERIFY = '0x0000000000000000000000000000000000000a01';
const statusIface = new ethers.Interface(['function pqcKeyStatus(address) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)']);
const verifyIface = new ethers.Interface(['function pqcVerify(bytes pubkey, bytes signature, bytes message) view returns (bool valid)']);
const sData = await provider.call({ to: PQC_STATUS, data: statusIface.encodeFunctionData('pqcKeyStatus', [evmAddr]) });
const [registered, alg, pubkeyHex, pop] = statusIface.decodeFunctionResult('pqcKeyStatus', sData);
const onChainPk = ethers.getBytes(pubkeyHex);
console.log('merchant evm:', evmAddr);
console.log('pqcKeyStatus: registered=' + registered + ' alg=' + alg + ' pkLen=' + onChainPk.length + ' possessionProven=' + pop);
console.log('derived pk == on-chain pk:', Buffer.from(pqKey.publicKey).equals(Buffer.from(onChainPk)));
if (!registered || !pop || onChainPk.length !== 2592 || !Buffer.from(pqKey.publicKey).equals(Buffer.from(onChainPk))) {
  throw new Error('merchant key is not the PoP-registered on-chain key — abort');
}

const data = 'day1-probe|2026-11-29|signarbitrary-prefix';
const prefixed = 'qorechain-msg-v1|qorechain-diana|' + data;
const wrongChain = 'qorechain-msg-v1|qorechain-vladi|' + data;
const prefixedBytes = new TextEncoder().encode(prefixed);
const sig = pqc.mldsa87.sign(pqKey.secretKey, prefixedBytes);
console.log('sig len:', sig.length, 'local verify:', pqc.mldsa87.verify(pqKey.publicKey, prefixedBytes, sig));

async function onChainVerify(msgBytes) {
  const res = await provider.call({ to: PQC_VERIFY, data: verifyIface.encodeFunctionData('pqcVerify', [onChainPk, sig, msgBytes]) });
  return verifyIface.decodeFunctionResult('pqcVerify', res)[0];
}
const okPrefixed = await onChainVerify(prefixedBytes);
const okRaw = await onChainVerify(new TextEncoder().encode(data));
const okWrongChain = await onChainVerify(new TextEncoder().encode(wrongChain));
console.log('pqcVerify(prefixed "qorechain-msg-v1|qorechain-diana|" + data):', okPrefixed);
console.log('pqcVerify(raw data, no prefix):', okRaw);
console.log('pqcVerify(wrong chainId vladi):', okWrongChain);
const pass = okPrefixed === true && okRaw === false && okWrongChain === false;
console.log(pass ? 'PREFIX-PROOF PASS' : 'PREFIX-PROOF FAIL');
fs.writeFileSync(process.env.HOME + '/workspace/qorechain-friend/probes/signarbitrary-prefix-fixture.json', JSON.stringify({
  merchantEvm: evmAddr, data, prefixed,
  pk: Buffer.from(onChainPk).toString('hex'),
  sig: Buffer.from(sig).toString('hex'),
  onChain: { prefixed: okPrefixed, raw: okRaw, wrongChain: okWrongChain },
  note: 'Contract-side proof only. A live QoreX signArbitrary signature is still pending (day-1 probe (a)).',
}, null, 2));
console.log('fixture saved (public parts only, no secret)');
process.exit(pass ? 0 : 1);

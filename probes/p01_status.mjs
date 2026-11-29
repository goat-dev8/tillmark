import { ethers } from 'ethers';
import fs from 'fs';
import { bech32 } from 'bech32';
import * as pqc from '@qorechain/pqc';
import * as qs from '@qorechain/qoresign';

const env = fs.readFileSync(process.env.HOME + '/workspace/user/files/env.txt', 'utf8');
const seed = env.split('\n').find(l => l.startsWith('seed='))?.slice(5).trim();
const wallet = ethers.Wallet.fromPhrase(seed);
const addr = wallet.address.toLowerCase();
const bytes = ethers.getBytes(addr);
const bech = bech32.encode('qor', bech32.toWords(bytes));
console.log('evm:', addr);
console.log('bech32:', bech);

// REST account record (needs bech32)
const rest = await fetch(`https://api-testnet.qore.host/qorechain/pqc/v1/account/${bech}`);
console.log('REST account status:', rest.status);
console.log(await rest.text().then(t => t.slice(0, 900)));

// on-chain key status
const provider = new ethers.JsonRpcProvider('https://evm-testnet.qore.host');
const iface = new ethers.Interface(['function pqcKeyStatus(address) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)']);
const data = await provider.call({ to: '0x0000000000000000000000000000000000000a02', data: iface.encodeFunctionData('pqcKeyStatus', [addr]) });
const [registered, alg, pubkey, pop] = iface.decodeFunctionResult('pqcKeyStatus', data);
console.log('onchain: registered=', registered, 'alg=', alg, 'pubkeyBytes=', ethers.getBytes(pubkey).length, 'pop=', pop);
console.log('onchain pubkey hex prefix:', pubkey.slice(0, 66));

// canonical PQ key derivation from mnemonic
try {
  const derived = qs.deriveCanonicalPqKey ? qs.deriveCanonicalPqKey(seed, bech) : null;
  console.log('deriveCanonicalPqKey keys:', derived ? Object.keys(derived) : 'fn-missing');
} catch (e) { console.log('deriveCanonical err:', e.message); }
// try pqKeyFromSeed / deriveHdPqKey variants
for (const fn of ['pqKeyFromSeed','deriveHdPqKey']) {
  try {
    const r = qs[fn](seed);
    console.log(fn, '->', r && typeof r === 'object' ? Object.keys(r) : typeof r);
  } catch (e) { console.log(fn, 'err:', e.message.slice(0,120)); }
}
// EVM window
const w = await fetch(`https://api-testnet.qore.host/qorechain/pqc/v1/evm_window/${bech}`);
console.log('window status:', w.status, (await w.text()).slice(0, 600));

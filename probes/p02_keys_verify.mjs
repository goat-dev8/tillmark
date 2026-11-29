import { ethers } from 'ethers';
import fs from 'fs';
import { bech32 } from 'bech32';
import * as pqc from '@qorechain/pqc';
import * as qs from '@qorechain/qoresign';

const env = fs.readFileSync(process.env.HOME + '/workspace/user/files/env.txt', 'utf8');
const seed = env.split('\n').find(l => l.startsWith('seed='))?.slice(5).trim();
const wallet = ethers.Wallet.fromPhrase(seed);
const addr = wallet.address.toLowerCase();
const bech = bech32.encode('qor', bech32.toWords(ethers.getBytes(addr)));

const provider = new ethers.JsonRpcProvider('https://evm-testnet.qore.host');
const iface = new ethers.Interface(['function pqcKeyStatus(address) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)']);
const data = await provider.call({ to: '0x0000000000000000000000000000000000000a02', data: iface.encodeFunctionData('pqcKeyStatus', [addr]) });
const [registered, alg, pubkeyHex, pop] = iface.decodeFunctionResult('pqcKeyStatus', data);
const regPk = ethers.getBytes(pubkeyHex);
console.log('registered pk len:', regPk.length, 'pop:', pop);

// candidate 1: canonical derivation
const canon = qs.deriveCanonicalPqKey({ mnemonic: seed, address: bech });
console.log('canonical pk match:', Buffer.from(canon.publicKey).equals(Buffer.from(regPk)), 'pkLen:', canon.publicKey.length, 'skLen:', canon.secretKey.length);
// candidate 2: legacy bridge shake256(mnemonic)
const legacySeed = pqc.shake256(new TextEncoder().encode(seed), 32);
const legacy = qs.pqKeyFromSeed(legacySeed);
console.log('legacy pk match:', Buffer.from(legacy.publicKey).equals(Buffer.from(regPk)));

// ---- P0.2: fresh keypair, sign, verify via precompile eth_call ----
const kp = pqc.mldsa87.keygen();
console.log('fixture pk len:', kp.publicKey.length, 'sk len:', kp.secretKey.length);
const msg = new TextEncoder().encode('tillmark-probe-v1|hello-qorechain');
const sig = pqc.mldsa87.sign(kp.secretKey, msg);
console.log('sig len:', sig.length, 'local verify:', pqc.mldsa87.verify(kp.publicKey, msg, sig));
const vIface = new ethers.Interface(['function pqcVerify(bytes pubkey, bytes signature, bytes message) view returns (bool valid)']);
const callData = vIface.encodeFunctionData('pqcVerify', [kp.publicKey, sig, msg]);
console.log('pqcVerify call input bytes:', (callData.length - 2) / 2);
const res = await provider.call({ to: '0x0000000000000000000000000000000000000a01', data: callData });
console.log('pqcVerify on-chain (good sig):', vIface.decodeFunctionResult('pqcVerify', res)[0]);
const gas = await provider.estimateGas({ to: '0x0000000000000000000000000000000000000a01', data: callData });
console.log('pqcVerify eth_estimateGas:', gas.toString());
// tampered message must be false
const badMsg = new TextEncoder().encode('tillmark-probe-v1|hello-qorechaiX');
const res2 = await provider.call({ to: '0x0000000000000000000000000000000000000a01', data: vIface.encodeFunctionData('pqcVerify', [kp.publicKey, sig, badMsg]) });
console.log('pqcVerify on-chain (tampered msg):', vIface.decodeFunctionResult('pqcVerify', res2)[0]);
// wrong key must be false
const kp2 = pqc.mldsa87.keygen();
const res3 = await provider.call({ to: '0x0000000000000000000000000000000000000a01', data: vIface.encodeFunctionData('pqcVerify', [kp2.publicKey, sig, msg]) });
console.log('pqcVerify on-chain (wrong key):', vIface.decodeFunctionResult('pqcVerify', res3)[0]);
// persist fixture (public parts only) for contract tests
fs.writeFileSync('probes/fixture_p02.json', JSON.stringify({ pk: Buffer.from(kp.publicKey).toString('hex'), sig: Buffer.from(sig).toString('hex'), msg: Buffer.from(msg).toString('hex'), msgText: 'tillmark-probe-v1|hello-qorechain' }, null, 2));
console.log('fixture saved (pk+sig only, no secret)');

// Relayer for day-1 probe A: submits ProbeVerifier.record(user, data, sig)
// from the funded deployer EVM account, so a live QoreX signArbitrary signature
// ends in an on-chain tx hash + ArbitraryVerified event.
// Usage (from ~/workspace/qorechain-friend/tillmark — node_modules live there):
//   node probes/relay-record.mjs <userEvm0x> "<data>" <sigHex0x>
// Secrets are read transiently from env.txt and never printed.
// Testnet only (qorechain-diana).
import { ethers } from 'ethers';
import fs from 'fs';

const [user, data, sigHex] = process.argv.slice(2);
if (!user || !data || !sigHex) {
  console.error('usage: node probes/relay-record.mjs <userEvm0x> "<data>" <sigHex0x>');
  process.exit(2);
}
const env = fs.readFileSync(process.env.HOME + '/workspace/user/files/env.txt', 'utf8');
const seed = env.split('\n').find((l) => l.startsWith('seed='))?.slice(5).trim();
if (!seed) throw new Error('no seed= in env.txt');
const wallet = ethers.Wallet.fromPhrase(seed);
const provider = new ethers.JsonRpcProvider('https://evm-testnet.qore.host');
const signer = wallet.connect(provider);
const VERIFIER = '0xd54575191095b863459119E7b853Dad50E569241';
const iface = new ethers.Interface([
  'function record(address user, bytes data, bytes sig) returns (bool)',
  'event ArbitraryVerified(address indexed user, bytes32 indexed dataHash, bool valid, bool possessionProven)',
]);
const contract = new ethers.Contract(VERIFIER, iface, signer);
console.log('relayer:', signer.address, 'user:', user, 'data:', JSON.stringify(data));
const tx = await contract.record(user, new TextEncoder().encode(data), sigHex, { gasLimit: 1000000 });
console.log('txHash:', tx.hash);
const receipt = await tx.wait();
console.log('status:', receipt.status, 'block:', receipt.blockNumber);
const evt = receipt.logs.map((l) => { try { return iface.parseLog(l); } catch { return null; } }).find(Boolean);
console.log('event:', evt ? { valid: evt.args.valid, possessionProven: evt.args.possessionProven } : '(no event parsed)');
process.exit(receipt.status === 1 && evt?.args.valid ? 0 : 1);

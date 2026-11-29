// Manual relayer for merchant registration (Pattern A fallback).
// Submits TillmarkCheckout.registerMerchant(merchant, name, payout, sig)
// from the funded deployer EVM account, so a merchant-registration
// signature ends in an on-chain tx hash + MerchantRegistered event.
// This is the fallback when the Render relayer endpoint is down, or the
// way to prove the contract path without the server.
// Usage (from ~/workspace/qorechain-friend/tillmark — node_modules live there):
//   node probes/relay-register.mjs <contract0x> <merchant0x> "<name>" <payout0x> <sigHex0x>
// The contract must be the v2 source (registerMerchant + prefixed
// verification); the deployed v1 contract has no registerMerchant and this
// script will fail against it — see docs/REDEPLOY_AND_RELAYER.md.
// Secrets are read transiently from env.txt and never printed.
// Testnet only (qorechain-diana).
import { ethers } from 'ethers';
import fs from 'fs';

const [contractAddr, merchant, name, payout, sigHex] = process.argv.slice(2);
if (!contractAddr || !merchant || !name || !payout || !sigHex) {
  console.error('usage: node probes/relay-register.mjs <contract0x> <merchant0x> "<name>" <payout0x> <sigHex0x>');
  process.exit(2);
}
const env = fs.readFileSync(process.env.HOME + '/workspace/user/files/env.txt', 'utf8');
const seed = env.split('\n').find((l) => l.startsWith('seed='))?.slice(5).trim();
if (!seed) throw new Error('no seed= in env.txt');
const wallet = ethers.Wallet.fromPhrase(seed);
const provider = new ethers.JsonRpcProvider('https://evm-testnet.qore.host');
const signer = wallet.connect(provider);
const iface = new ethers.Interface([
  'function registerMerchant(address merchant, string name, address payout, bytes signature)',
  'function merchants(address) view returns (string name, address payout, uint64 registeredAt)',
  'event MerchantRegistered(address indexed merchant, string name, address indexed payout)',
]);
const contract = new ethers.Contract(contractAddr, iface, signer);
console.log('relayer:', signer.address, 'contract:', contractAddr, 'merchant:', merchant, 'name:', JSON.stringify(name), 'payout:', payout);
const tx = await contract.registerMerchant(merchant, name, payout, sigHex, { gasLimit: 1000000 });
console.log('txHash:', tx.hash);
const receipt = await tx.wait();
console.log('status:', receipt.status, 'block:', receipt.blockNumber);
const evt = receipt.logs.map((l) => { try { return iface.parseLog(l); } catch { return null; } }).find(Boolean);
console.log('event:', evt ? { merchant: evt.args.merchant, name: evt.args.name, payout: evt.args.payout } : '(no event parsed)');
const record = await contract.merchants(merchant);
console.log('merchants():', { name: record[0], payout: record[1], registeredAt: record[2].toString() });
process.exit(receipt.status === 1 && evt ? 0 : 1);

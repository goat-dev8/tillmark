import { ethers } from 'ethers';
import fs from 'fs';
const env = fs.readFileSync(process.env.HOME + '/workspace/user/files/env.txt', 'utf8');
const seed = env.split('\n').find(l => l.startsWith('seed='))?.slice(5).trim();
if (!seed) { console.log('NO_SEED'); process.exit(1); }
const wallet = ethers.Wallet.fromPhrase(seed); // standard m/44'/60'/0'/0/0
console.log('deployerEvm:', wallet.address);
const provider = new ethers.JsonRpcProvider('https://evm-testnet.qore.host');
const bal = await provider.getBalance(wallet.address);
console.log('balanceWei:', bal.toString());
console.log('balanceQOR:', ethers.formatEther(bal));
console.log('block:', await provider.getBlockNumber());
console.log('nonce:', await provider.getTransactionCount(wallet.address));

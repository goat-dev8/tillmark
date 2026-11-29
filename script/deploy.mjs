// Deploy TillmarkCheckout to Diana (testnet only).
// Usage: node script/deploy.mjs
// Reads the deployer seed from ~/workspace/user/files/env.txt (never prints it).
// Writes the address + tx hash to docs/DEPLOY.md and prints them (no secrets).
import { ethers } from 'ethers';
import fs from 'fs';
import * as cosmos from './cosmos.mjs';

const artifact = JSON.parse(fs.readFileSync(new URL('../out/TillmarkCheckout.sol/TillmarkCheckout.json', import.meta.url)));
const env = fs.readFileSync(process.env.HOME + '/workspace/user/files/env.txt', 'utf8');
const seed = env.split('\n').find((l) => l.startsWith('seed='))?.slice(5).trim();
if (!seed) throw new Error('no seed in env.txt');

const provider = new ethers.JsonRpcProvider(cosmos.EVM_RPC);
const wallet = ethers.Wallet.fromPhrase(seed, provider);
console.log('deployer:', wallet.address);
console.log('block:', await provider.getBlockNumber());
console.log('nonce:', await provider.getTransactionCount(wallet.address));

// window check (deployer must have an open EVM window)
const bech = 'qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz';
const w = await fetch(`${cosmos.REST}/qorechain/pqc/v1/evm_window/${bech}`).then((r) => r.json());
console.log('window:', JSON.stringify({ live: w.live, remaining_blocks: w.remaining_blocks, remaining_txs: w.remaining_txs, remaining_value: w.remaining_value }));
if (!w.live) throw new Error('deployer has no live EVM window — run step4 first');

const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, wallet);
const gasPrice = (await provider.getFeeData()).gasPrice;
console.log('gasPrice wei:', gasPrice?.toString());
const deployTx = await factory.getDeployTransaction();
const est = await provider.estimateGas({ ...deployTx, from: wallet.address });
console.log('deploy eth_estimateGas:', est.toString());
const gasLimit = (est * 120n) / 100n; // 20% headroom
const contract = await factory.deploy({ gasLimit, gasPrice });
console.log('deploy tx sent:', contract.deploymentTransaction().hash);
const receipt = await contract.waitForDeployment().then(() => contract.deploymentTransaction().wait());
const address = await contract.getAddress();
console.log('CONTRACT_ADDRESS:', address);
console.log('deploy tx:', receipt.hash);
console.log('deploy block:', receipt.blockNumber, 'status:', receipt.status);
console.log('deploy gasLimit:', gasLimit.toString(), 'gasUsed (receipt):', receipt.gasUsed.toString());
const code = await provider.getCode(address);
console.log('eth_getCode length bytes:', (code.length - 2) / 2, 'non-empty:', code !== '0x');
console.log('explorer:', `https://explore.qore.network/tx/${receipt.hash}`);

const md = `# TillmarkCheckout — Diana deployment

- Network: qorechain-diana (EVM chain id 9800). Testnet only; testnet QOR is not money.
- Contract: \`${address}\`
- Deploy tx: \`${receipt.hash}\`
- Deploy block: ${receipt.blockNumber}
- Deploy gas limit: ${gasLimit.toString()} — receipt gasUsed: ${receipt.gasUsed.toString()} (receipt gasUsed is floored at 50% of the gas limit on Diana; see probes)
- Deployer: \`${wallet.address}\`
- Explorer: https://explore.qore.network/tx/${receipt.hash}
- Bytecode verified via \`eth_getCode\`: ${(code.length - 2) / 2} bytes at the address above.

## Live tests

See \`script/live_test.mjs\` output (recorded below after the run).
`;
fs.writeFileSync(new URL('../docs/DEPLOY.md', import.meta.url), md);
console.log('wrote docs/DEPLOY.md');
fs.writeFileSync(new URL('../script/deployment.json', import.meta.url), JSON.stringify({ address, deployTx: receipt.hash, deployBlock: receipt.blockNumber, deployer: wallet.address }, null, 2));
console.log('wrote script/deployment.json');

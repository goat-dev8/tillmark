// Tillmark test-merchant setup on Diana (testnet only).
// Usage: node script/setup_merchant.mjs <step>
//   step1  verify deployer keys + create fresh merchant key file (gitignored)
//   step2  fund merchant with 2 QOR via Cosmos MsgSend (hybrid-signed by deployer)
//   step3  P0.4 EVM tests: no-PQ-key account pays OK; PQ account without window fails
//   step4  open EVM window for deployer (hybrid-signed MsgOpenEVMWindow)
//   step5  register merchant PQ key V2 + PoP (classical-signed first registration)
//   step6  verify merchant status via REST + pqcKeyStatus
// Secrets are NEVER printed. Only addresses, hashes and codes are logged.
import { ethers } from 'ethers';
import fs from 'fs';
import * as qs from '@qorechain/qoresign';
import * as cosmos from './cosmos.mjs';

const KEY_FILE = new URL('./merchant-test-key.json', import.meta.url).pathname;
const DEPLOYER_BECH = 'qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz';

function loadEnvSeed() {
  const env = fs.readFileSync(process.env.HOME + '/workspace/user/files/env.txt', 'utf8');
  const seed = env.split('\n').find((l) => l.startsWith('seed='))?.slice(5).trim();
  if (!seed) throw new Error('no seed in env.txt');
  return seed;
}
function loadMerchant() {
  const j = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'));
  const classical = qs.deriveClassicalKey({ mnemonic: j.mnemonic, type: 'eth_secp256k1' });
  const pqKey = qs.deriveCanonicalPqKey({ mnemonic: j.mnemonic, address: j.bech32 });
  return { ...j, classical, pqKey };
}
function loadDeployer() {
  const seed = loadEnvSeed();
  const classical = qs.deriveClassicalKey({ mnemonic: seed, type: 'eth_secp256k1' });
  const pqKey = qs.deriveCanonicalPqKey({ mnemonic: seed, address: DEPLOYER_BECH });
  return { mnemonic: seed, bech32: DEPLOYER_BECH, classical, pqKey };
}

const step = process.argv[2];

if (step === 'step1') {
  const d = loadDeployer();
  const onchainB64 = 'Awp2V1Zjvz6R+pKqC1WWFKBwZCX6lWAW33mcfQKfDQFc';
  const derivedB64 = Buffer.from(d.classical.publicKey).toString('base64');
  console.log('deployer classical pubkey matches on-chain:', derivedB64 === onchainB64);
  console.log('deployer address:', qs.addressFromPublicKey(d.classical.publicKey, 'eth_secp256k1'));
  console.log('deployer canonical PQ pk matches registered: (checked in P0.2 probe)');
  // fresh merchant
  const m = ethers.Wallet.createRandom();
  const mnemonic = m.mnemonic.phrase;
  const classical = qs.deriveClassicalKey({ mnemonic, type: 'eth_secp256k1' });
  const addr = qs.addressFromPublicKey(classical.publicKey, 'eth_secp256k1');
  const pqKey = qs.deriveCanonicalPqKey({ mnemonic, address: addr.bech32 });
  const rec = {
    note: 'TESTNET ONLY test merchant key. Never use on mainnet. Never commit.',
    evmAddress: addr.hex,
    bech32: addr.bech32,
    pqPublicKeyHex: Buffer.from(pqKey.publicKey).toString('hex'),
    mnemonic,
  };
  fs.writeFileSync(KEY_FILE, JSON.stringify(rec, null, 2), { mode: 0o600 });
  console.log('merchant created:', addr.hex, addr.bech32);
  console.log('merchant PQ pubkey bytes:', pqKey.publicKey.length);
  console.log('key file:', KEY_FILE, '(gitignored, mode 0600)');
} else if (step === 'step2') {
  const d = loadDeployer();
  const m = loadMerchant();
  const before = await cosmos.getBalances(m.bech32);
  console.log('merchant balances before:', JSON.stringify(before));
  const msg = { typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: cosmos.msgSendEncode(d.bech32, m.bech32, 2000000) };
  const res = await cosmos.sendCosmosTx({ signer: d, msg, gasLimit: 400000, feeUqor: 40000 });
  console.log('MsgSend broadcast:', JSON.stringify(res));
  if (res.code !== 0) { console.log('BROADCAST FAILED'); process.exit(1); }
  const wait = await cosmos.waitTx(res.txhash);
  console.log('MsgSend confirmed:', JSON.stringify(wait));
  const after = await cosmos.getBalances(m.bech32);
  console.log('merchant balances after:', JSON.stringify(after));
  const provider = new ethers.JsonRpcProvider(cosmos.EVM_RPC);
  console.log('merchant EVM balance wei:', (await provider.getBalance(m.evmAddress)).toString());
  console.log('merchant EVM balance QOR:', ethers.formatEther(await provider.getBalance(m.evmAddress)));
} else if (step === 'step3') {
  // P0.4: EVM transfer from no-PQ-key account (merchant, pre-registration) vs
  // PQ-registered account without an open window (deployer).
  const m = loadMerchant();
  const d = loadDeployer();
  const provider = new ethers.JsonRpcProvider(cosmos.EVM_RPC);
  const merchantWallet = ethers.Wallet.fromPhrase(m.mnemonic, provider);
  console.log('merchant wallet address:', merchantWallet.address);
  // (a) no-PQ-key account sends 0.01 QOR to deployer
  try {
    const tx = await merchantWallet.sendTransaction({ to: '0xB9c49f02fBcFaD4390A255F5647410e2E38d0D48', value: ethers.parseEther('0.01'), gasLimit: 100000 });
    console.log('P0.4a no-PQ-key EVM transfer SENT tx:', tx.hash);
    const rc = await tx.wait();
    console.log('P0.4a receipt status:', rc.status, 'gasUsed:', rc.gasUsed.toString(), 'block:', rc.blockNumber);
  } catch (e) {
    console.log('P0.4a no-PQ-key EVM transfer FAILED:', e.message.slice(0, 500));
  }
  // (b) PQ-registered account with NO open window sends 0.01 QOR to merchant
  const deployerWallet = ethers.Wallet.fromPhrase(loadEnvSeed(), provider);
  try {
    const tx = await deployerWallet.sendTransaction({ to: m.evmAddress, value: ethers.parseEther('0.01'), gasLimit: 100000 });
    console.log('P0.4b PQ-no-window EVM transfer SENT tx:', tx.hash);
    const rc = await tx.wait(1, 60000).catch((e) => { console.log('P0.4b wait error:', e.message.slice(0, 300)); return null; });
    if (rc) console.log('P0.4b receipt status:', rc.status, 'gasUsed:', rc.gasUsed.toString(), 'block:', rc.blockNumber);
  } catch (e) {
    console.log('P0.4b PQ-no-window EVM transfer FAILED:', e.message.slice(0, 800));
    console.log('P0.4b error code:', e.code, 'reason:', e.reason);
  }
} else if (step === 'step4') {
  const d = loadDeployer();
  const maxValue = process.env.MAX_VALUE_UQOR || '100000000';
  const msg = {
    typeUrl: '/qorechain.pqc.v1.MsgOpenEVMWindow',
    value: cosmos.msgOpenEvmWindowEncode({ sender: d.bech32, blocks: 7200, maxTxs: 50, maxValue }),
  };
  const res = await cosmos.sendCosmosTx({ signer: d, msg, gasLimit: 400000, feeUqor: 80000 });
  console.log('OpenEVMWindow broadcast:', JSON.stringify(res));
  if (res.code !== 0) { console.log('BROADCAST FAILED'); process.exit(1); }
  const wait = await cosmos.waitTx(res.txhash);
  console.log('OpenEVMWindow confirmed:', JSON.stringify(wait));
  const w = await fetch(`${cosmos.REST}/qorechain/pqc/v1/evm_window/${d.bech32}`).then((r) => r.json());
  console.log('window read-back:', JSON.stringify(w));
} else if (step === 'step5') {
  const m = loadMerchant();
  const any = qs.buildRegisterPqKeyMessage({
    chainId: cosmos.CHAIN_ID,
    account: m.bech32,
    pqKey: { publicKey: m.pqKey.publicKey, secretKey: m.pqKey.secretKey },
    classicalPublicKey: m.classical.publicKey,
  });
  console.log('register msg typeUrl:', any.typeUrl, 'value bytes:', any.value.length);
  // first registration: classical-only signing (account has no key yet)
  const res = await cosmos.sendCosmosTx({
    signer: { ...m, pqKey: undefined },
    msg: any,
    gasLimit: 600000,
    feeUqor: 60000,
  });
  console.log('RegisterV2 broadcast:', JSON.stringify(res));
  if (res.code !== 0) { console.log('BROADCAST FAILED'); process.exit(1); }
  const wait = await cosmos.waitTx(res.txhash);
  console.log('RegisterV2 confirmed:', JSON.stringify(wait));
} else if (step === 'step6') {
  const m = loadMerchant();
  const rest = await fetch(`${cosmos.REST}/qorechain/pqc/v1/account/${m.bech32}`).then((r) => r.json());
  console.log('REST account:', JSON.stringify(rest).slice(0, 400));
  const provider = new ethers.JsonRpcProvider(cosmos.EVM_RPC);
  const iface = new ethers.Interface(['function pqcKeyStatus(address) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)']);
  const data = await provider.call({ to: '0x0000000000000000000000000000000000000a02', data: iface.encodeFunctionData('pqcKeyStatus', [m.evmAddress]) });
  const [registered, alg, pubkey, pop] = iface.decodeFunctionResult('pqcKeyStatus', data);
  console.log('pqcKeyStatus merchant: registered=', registered, 'alg=', alg.toString(), 'pubkeyBytes=', ethers.getBytes(pubkey).length, 'possessionProven=', pop);
} else {
  console.log('usage: node script/setup_merchant.mjs <step1|step2|step3|step4|step5|step6>');
  process.exit(2);
}

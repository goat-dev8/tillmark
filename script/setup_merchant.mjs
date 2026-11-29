// Tillmark test-merchant setup on Diana (testnet only).
// Usage: node script/setup_merchant.mjs <step>
//   step1  verify deployer keys + create fresh merchant (mnemonic -> env.txt only)
//   step2  fund merchant with 2 QOR via Cosmos MsgSend (hybrid-signed by deployer)
//   step3  P0.4 EVM tests: no-PQ-key account pays OK; PQ account without window fails
//   step4  open SCOPED EVM window for deployer (hybrid-signed MsgOpenEVMWindow,
//          allowedTargets = [TillmarkCheckout v2] only — the window admits
//          calls to the checkout contract and nothing else)
//   step5  register merchant PQ key V2 + PoP (classical-signed first registration)
//   step6  verify merchant status via REST + pqcKeyStatus
// Secrets are NEVER printed. Only addresses, hashes and codes are logged.
import { ethers } from 'ethers';
import fs from 'fs';
import * as qs from '@qorechain/qoresign';
import * as cosmos from './cosmos.mjs';

const DEPLOYER_BECH = 'qor1h8zf7qhme7k58y9z2h6kgaqsut3c6r2ge3svdz';
const ENV_PATH = process.env.HOME + '/workspace/user/files/env.txt';

function loadEnv() {
  return fs.readFileSync(ENV_PATH, 'utf8');
}
function loadEnvSeed() {
  const seed = loadEnv().split('\n').find((l) => l.startsWith('seed='))?.slice(5).trim();
  if (!seed) throw new Error('no seed in env.txt');
  return seed;
}
// Test merchant key: from env.txt only (TILLMARK_MERCHANT_MNEMONIC). No key
// file is ever written — the previous merchant-test-key.json flow was
// removed when that key was rotated (Nov 2026). Never print the mnemonic.
function loadMerchant() {
  const mnemonic = loadEnv().split('\n').find((l) => l.startsWith('TILLMARK_MERCHANT_MNEMONIC='))?.slice('TILLMARK_MERCHANT_MNEMONIC='.length).trim();
  if (!mnemonic) throw new Error('no TILLMARK_MERCHANT_MNEMONIC in env.txt (run step1 first)');
  const classical = qs.deriveClassicalKey({ mnemonic, type: 'eth_secp256k1' });
  const addr = qs.addressFromPublicKey(classical.publicKey, 'eth_secp256k1');
  const pqKey = qs.deriveCanonicalPqKey({ mnemonic, address: addr.bech32 });
  return { mnemonic, evmAddress: addr.hex, bech32: addr.bech32, classical, pqKey, pqPublicKeyHex: Buffer.from(pqKey.publicKey).toString('hex') };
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
  // fresh merchant (stored in env.txt only — never in a key file)
  const m = ethers.Wallet.createRandom();
  const mnemonic = m.mnemonic.phrase;
  const classical = qs.deriveClassicalKey({ mnemonic, type: 'eth_secp256k1' });
  const addr = qs.addressFromPublicKey(classical.publicKey, 'eth_secp256k1');
  const pqKey = qs.deriveCanonicalPqKey({ mnemonic, address: addr.bech32 });
  let envTxt = loadEnv();
  if (/^TILLMARK_MERCHANT_MNEMONIC=/m.test(envTxt)) {
    console.log('TILLMARK_MERCHANT_MNEMONIC already present in env.txt — remove that line first to rotate (deliberate step, never automatic)');
    process.exit(1);
  }
  if (!envTxt.endsWith('\n')) envTxt += '\n';
  envTxt += `TILLMARK_MERCHANT_MNEMONIC=${mnemonic}\n`;
  fs.writeFileSync(ENV_PATH, envTxt);
  console.log('merchant created:', addr.hex, addr.bech32);
  console.log('merchant PQ pubkey bytes:', pqKey.publicKey.length);
  console.log('merchant mnemonic stored in env.txt as TILLMARK_MERCHANT_MNEMONIC (never printed, never in a repo file)');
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
  // Scoped window (fest FAQ: "a scoped window (limited blocks, transactions,
  // value and targets) is the safer choice"; allowed_targets is checked
  // against the transaction's recipient only, so list the checkout — the
  // contract's own pqcVerify/pqcKeyStatus calls are not checked). The window
  // admits ONLY calls to TillmarkCheckout v2: payments and the relayer's
  // merchant-register call both target it. Deploy before opening (a window
  // with allowed_targets refuses contract creation); probes that send
  // elsewhere need their own separate window.
  const checkout = JSON.parse(fs.readFileSync(new URL('./deployment.json', import.meta.url), 'utf8')).address;
  const maxValue = process.env.MAX_VALUE_UQOR || '100000000';
  const msg = {
    typeUrl: '/qorechain.pqc.v1.MsgOpenEVMWindow',
    value: cosmos.msgOpenEvmWindowEncode({ sender: d.bech32, blocks: 7200, maxTxs: 50, maxValue, allowedTargets: [checkout] }),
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

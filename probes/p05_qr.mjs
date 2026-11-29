import QRCode from 'qrcode';
import { ethers } from 'ethers';

// realistic invoice body (canonical JSON, fixed key order) — mirrors shared lib
const body = {
  version: 'tillmark-invoice-v1', chainId: 9800,
  contract: '0x0000000000000000000000000000000000000000',
  merchant: '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f',
  payee: '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f',
  amount: '10000000000000000', denom: 'uqor',
  orderId: 'coffee-001', orderIdHash: ethers.keccak256(ethers.toUtf8Bytes('coffee-001')),
  expiryBlock: 10950000, nonce: '1',
};
const bodyJson = JSON.stringify(body);
console.log('invoice body JSON bytes:', new TextEncoder().encode(bodyJson).length);
// (a) QR payload: body + digest + short URL (the shared-lib plan)
const qrPayload = JSON.stringify({ v: 1, id: 'abcdef0123456789', url: 'https://tillmark.example/i/abcdef0123456789', digest: ethers.keccak256(ethers.toUtf8Bytes('msg')), body });
const qrBytes = new TextEncoder().encode(qrPayload).length;
console.log('QR payload bytes (body+digest+url):', qrBytes);
try {
  const qr = QRCode.create(qrPayload, { errorCorrectionLevel: 'L' });
  console.log('QR payload encodes OK: version', qr.version, 'modules', qr.modules.size);
} catch (e) { console.log('QR payload FAILED:', e.message); }
// (b) raw 4627-byte signature in one QR
const sig = new Uint8Array(4627).fill(0xab);
const sigB64 = Buffer.from(sig).toString('base64');
console.log('sig base64 chars:', sigB64.length, '| sig hex chars:', 4627 * 2);
for (const [label, text] of [['sig raw bytes as latin1', Buffer.from(sig).toString('latin1')], ['sig base64', sigB64], ['sig hex', Buffer.from(sig).toString('hex')]]) {
  try {
    const qr = QRCode.create(text, { errorCorrectionLevel: 'L' });
    console.log(label, '-> encoded, version', qr.version);
  } catch (e) { console.log(label, '-> FAILED:', e.message.slice(0, 120)); }
}
// (c) short URL only
const shortUrl = 'https://tillmark.example/i/abcdef0123456789';
try {
  const qr = QRCode.create(shortUrl, { errorCorrectionLevel: 'M' });
  console.log('short URL encodes OK: version', qr.version, 'bytes:', shortUrl.length);
} catch (e) { console.log('short URL FAILED:', e.message); }

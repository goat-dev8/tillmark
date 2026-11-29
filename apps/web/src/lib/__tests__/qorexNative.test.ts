import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  SIGN_ARBITRARY_NOT_SUPPORTED_MESSAGE,
  findQorexNative,
  isSignArbitraryNotSupportedError,
  nativeChainId,
  normalizeQorexSignature,
  qorBech32ToEvmAddress,
  signArbitraryWithQorex,
  signFreeProof,
} from '../qorexNative';

function stubWindow(native: unknown) {
  vi.stubGlobal('window', {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true,
    qorex: native === undefined ? undefined : { native },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('nativeChainId', () => {
  it('maps Diana 9800 and mainnet 9801', () => {
    expect(nativeChainId(9800)).toBe('qorechain-diana');
    expect(nativeChainId(9801)).toBe('qorechain-vladi');
    expect(nativeChainId(1)).toBeNull();
    expect(nativeChainId(null)).toBeNull();
  });
});

describe('findQorexNative — poll-retry', () => {
  it('finds the native provider the official helper exposes', async () => {
    // getQorexNative requires getKey + signDirect functions to be present.
    const fake = {
      isQoreX: true,
      capabilities: ['signArbitrary'],
      getKey: vi.fn(),
      signDirect: vi.fn(),
    };
    stubWindow(fake);
    const found = await findQorexNative(200);
    expect(found).toBe(fake);
  });
  it('returns undefined when the lane never appears', async () => {
    stubWindow(undefined);
    await expect(findQorexNative(50)).resolves.toBeUndefined();
  });
  it('finds a lane injected after the first poll', async () => {
    const fake = { isQoreX: true, capabilities: [], getKey: vi.fn(), signDirect: vi.fn() };
    const win = {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => true,
    } as unknown as Record<string, unknown>;
    vi.stubGlobal('window', win);
    setTimeout(() => { win.qorex = { native: fake }; }, 150);
    const found = await findQorexNative(1500);
    expect(found).toBe(fake);
  });
});

describe('qorBech32ToEvmAddress', () => {
  it('decodes the live test merchant qor1 address to its EVM address', () => {
    expect(qorBech32ToEvmAddress('qor1yp0056t3787tvsp6vhkurak2lwduhqn0ycmn6q')).toBe(
      '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f',
    );
  });
  it('refuses a wrong prefix and a non-20-byte payload', () => {
    expect(() => qorBech32ToEvmAddress('cosmos1yp0056t3787tvsp6vhkurak2lwduhqn0ycmn6q')).toThrow();
    expect(() => qorBech32ToEvmAddress('not-an-address')).toThrow();
  });
});

describe('normalizeQorexSignature — the hybrid shape proven live by probe A', () => {
  const sig4627 = new Uint8Array(4627).fill(0xab);
  const sigHex = `0x${'ab'.repeat(4627)}`;
  const sig4627b64 = Buffer.from(sig4627).toString('base64');
  const sig64b64 = Buffer.from(new Uint8Array(64).fill(0xcd)).toString('base64');
  it('accepts 0x hex, a Uint8Array, and a { signature } wrapper', () => {
    expect(normalizeQorexSignature(sigHex)).toBe(sigHex);
    expect(normalizeQorexSignature(sig4627)).toBe(sigHex);
    expect(normalizeQorexSignature({ signature: sigHex, pub_key: { type: '', value: '' } })).toBe(sigHex);
  });
  it('accepts base64 (the StdSignature shape)', () => {
    const b64 = Buffer.from(sig4627).toString('base64');
    expect(normalizeQorexSignature({ signature: b64 })).toBe(sigHex);
  });
  it('takes pq.signature from the live hybrid object, not the 64-byte top-level signature', () => {
    // The exact shape QoreX returned live (probe A, coin-118; test loop 1,
    // coin-60): top-level `signature` is the classical 64-byte half.
    const hybrid = {
      signatureType: 'ml-dsa-87-hybrid',
      classical: { keyType: 'secp256k1', publicKey: 'A+5OY0zE7YPYjAF7utO6ZbvPgqL8Dri+yb9ssI2qxdgB', signature: sig64b64 },
      pq: { algorithmId: 1, signature: sig4627b64 },
      pub_key: { type: 'tendermint/PubKeySecp256k1', value: 'A+5OY0zE7YPYjAF7utO6ZbvPgqL8Dri+yb9ssI2qxdgB' },
      signature: sig64b64,
    };
    expect(normalizeQorexSignature(hybrid)).toBe(sigHex);
  });
  it('rejects a wrong-length signature and an unknown shape', () => {
    expect(() => normalizeQorexSignature(new Uint8Array(64))).toThrow(/4627/);
    expect(() => normalizeQorexSignature({ signature: 'aa' })).toThrow(/does not recognise|4627/);
    expect(() => normalizeQorexSignature(42)).toThrow(/does not recognise/);
  });
  it('says plainly when only the classical half came back (no pq field)', () => {
    const classicalOnly = {
      signatureType: 'ml-dsa-87-hybrid',
      classical: { keyType: 'secp256k1', signature: sig64b64 },
      signature: sig64b64,
    };
    expect(() => normalizeQorexSignature(classicalOnly)).toThrow(
      /64-byte signature, expected 4627.*classical half.*pq\.signature/,
    );
  });
});

describe('signArbitraryWithQorex — defensive Pattern A signing', () => {
  function fakeNative(overrides: Record<string, unknown> = {}) {
    return {
      isQoreX: true,
      capabilities: [],
      enable: vi.fn(async () => undefined),
      getKey: vi.fn(async () => ({ bech32Address: 'qor1yp0056t3787tvsp6vhkurak2lwduhqn0ycmn6q', algo: 'secp256k1', pubKey: new Uint8Array(33) })),
      signDirect: vi.fn(),
      signArbitrary: vi.fn(async () => ({ signature: `0x${'ab'.repeat(4627)}` })),
      ...overrides,
    };
  }

  it('signs the data and reports the prefixed bytes + the EVM address', async () => {
    stubWindow(fakeNative());
    const out = await signArbitraryWithQorex({ evmChainId: 9800, data: 'tillmark:merchant|My Shop|0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f' });
    expect(out.data).toBe('tillmark:merchant|My Shop|0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f');
    expect(out.signedMessage).toBe('qorechain-msg-v1|qorechain-diana|tillmark:merchant|My Shop|0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f');
    expect(out.evmAddress).toBe('0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f');
    expect(out.signatureHex).toBe(`0x${'ab'.repeat(4627)}`);
  });

  it('turns the documented refusal into the human signArbitrary-refusal message', async () => {
    stubWindow(fakeNative({
      signArbitrary: vi.fn(async () => { throw new Error('QoreX: signArbitrary not yet supported'); }),
    }));
    await expect(
      signArbitraryWithQorex({ evmChainId: 9800, data: 'tillmark:merchant|My Shop|0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f' }),
    ).rejects.toThrow(SIGN_ARBITRARY_NOT_SUPPORTED_MESSAGE);
    expect(isSignArbitraryNotSupportedError(new Error('QoreX: signArbitrary not yet supported'))).toBe(true);
    expect(isSignArbitraryNotSupportedError(new Error('user rejected'))).toBe(false);
  });

  it('refuses before any prompt when the wallet is on the wrong network', async () => {
    const fake = fakeNative();
    stubWindow(fake);
    await expect(signArbitraryWithQorex({ evmChainId: 1, data: 'x' })).rejects.toThrow(/Diana testnet first/);
    expect(fake.enable).not.toHaveBeenCalled();
  });

  it('reports a missing native lane instead of throwing a raw error', async () => {
    stubWindow(undefined);
    await expect(signArbitraryWithQorex({ evmChainId: 9800, data: 'x' })).rejects.toThrow(/native lane not found/);
  });
});

describe('signFreeProof', () => {
  it('enables, reads the account, and signs one short message — no transaction', async () => {
    const signArbitrary = vi.fn(async () => ({ signature: 'aa', pub_key: { type: '', value: '' } }));
    const fake = {
      isQoreX: true,
      capabilities: ['signArbitrary'],
      enable: vi.fn(async () => undefined),
      getKey: vi.fn(async () => ({ bech32Address: 'qor1testaddress', algo: 'secp256k1', pubKey: new Uint8Array(33) })),
      signDirect: vi.fn(),
      signArbitrary,
    };
    stubWindow(fake);
    const proof = await signFreeProof({ evmChainId: 9800 });
    expect(fake.enable).toHaveBeenCalledWith('qorechain-diana');
    expect(fake.getKey).toHaveBeenCalledWith('qorechain-diana');
    expect(signArbitrary).toHaveBeenCalledTimes(1);
    const signedMessage = (signArbitrary.mock.calls[0] as unknown[])[2] as string;
    expect(signedMessage).toContain('Tillmark free proof');
    expect(signedMessage).toContain('qor1testaddress');
    expect(signedMessage).toContain('Nonce: ');
    expect(proof).toEqual({ message: signedMessage, chainId: 'qorechain-diana', qorAddress: 'qor1testaddress' });
  });
  it('refuses on an unknown network before any prompt', async () => {
    const fake = { isQoreX: true, capabilities: [], enable: vi.fn(), getKey: vi.fn(), signDirect: vi.fn(), signArbitrary: vi.fn() };
    stubWindow(fake);
    await expect(signFreeProof({ evmChainId: 1 })).rejects.toThrow(/Diana testnet first/);
    expect(fake.enable).not.toHaveBeenCalled();
  });
  it('surfaces a not-yet-supported build honestly', async () => {
    const fake = {
      isQoreX: true,
      capabilities: [],
      enable: vi.fn(async () => undefined),
      getKey: vi.fn(async () => ({ bech32Address: 'qor1testaddress', algo: 'secp256k1', pubKey: new Uint8Array(33) })),
      signDirect: vi.fn(),
      signArbitrary: vi.fn(async () => { throw new Error('QoreX: signArbitrary not yet supported'); }),
    };
    stubWindow(fake);
    await expect(signFreeProof({ evmChainId: 9800 })).rejects.toThrow(/not yet supported/);
  });
});

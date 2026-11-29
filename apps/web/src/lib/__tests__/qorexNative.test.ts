import { describe, expect, it, vi, afterEach } from 'vitest';
import { findQorexNative, nativeChainId, signFreeProof } from '../qorexNative';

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

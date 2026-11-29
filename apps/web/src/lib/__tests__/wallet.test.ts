import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  CONNECT_ALREADY_PENDING_MESSAGE,
  CONNECT_TIMEOUT_MESSAGE,
  NO_WALLET_ERROR,
  NOT_SUPPORTED_YET_MESSAGE,
  QOREX_RDNS,
  SIGN_CLOSED_MESSAGE,
  WALLET_CLOSED_MESSAGE,
  WALLET_CONNECTION_KEY,
  clearStoredConnection,
  connectWallet,
  detectWalletName,
  discoverWalletProvider,
  ensureDianaChain,
  pickWalletProvider,
  providerErrorMessage,
  readStoredConnection,
  saveStoredConnection,
  type EIP1193Provider,
  type EIP6963ProviderDetail,
  type WindowLike,
} from '../wallet';

function mockProvider(methods: Record<string, unknown> = {}): EIP1193Provider & { calls: { method: string; params?: unknown[] }[] } {
  const calls: { method: string; params?: unknown[] }[] = [];
  const request = vi.fn(async ({ method, params }: { method: string; params?: unknown[] }) => {
    calls.push({ method, params });
    if (method in methods) {
      const v = methods[method];
      if (v instanceof Error) throw v;
      return v;
    }
    throw new Error(`unexpected method ${method}`);
  });
  return { request: request as EIP1193Provider['request'], calls };
}

function detail(rdns: string, name: string, provider: EIP1193Provider): EIP6963ProviderDetail {
  return { info: { uuid: `uuid-${rdns}`, name, icon: '', rdns }, provider };
}

const QOREX_ADDR = '0x205efa6971f1fcb6403a65edc1f6cafb9bcb826f';

describe('pickWalletProvider — QoreX first, window.ethereum last', () => {
  it('picks the EIP-6963 QoreX announcement over MetaMask', () => {
    const qorex = mockProvider();
    const mm = mockProvider();
    const picked = pickWalletProvider(
      [detail('io.metamask', 'MetaMask', mm), detail(QOREX_RDNS, 'QoreX', qorex)],
      undefined,
      mm,
    );
    expect(picked?.isQoreX).toBe(true);
    expect(picked?.name).toBe('QoreX');
    expect(picked?.source).toBe('eip6963-qorex');
    expect(picked?.provider).toBe(qorex);
  });

  it('falls back to window.qorex.evm when nothing announced', () => {
    const qorexEvm = mockProvider();
    const picked = pickWalletProvider([], qorexEvm, undefined);
    expect(picked?.isQoreX).toBe(true);
    expect(picked?.source).toBe('qorex-evm');
  });

  it('falls back to window.ethereum (MetaMask) when there is no QoreX', () => {
    const mm = mockProvider();
    (mm as unknown as Record<string, unknown>).isMetaMask = true;
    const picked = pickWalletProvider([], undefined, mm);
    expect(picked?.isQoreX).toBe(false);
    expect(picked?.name).toBe('MetaMask');
    expect(picked?.source).toBe('window-ethereum');
  });

  it('returns null when no wallet exists at all', () => {
    expect(pickWalletProvider([], undefined, undefined)).toBeNull();
  });

  it('never mistakes window.ethereum for QoreX', () => {
    const eth = mockProvider();
    const picked = pickWalletProvider([], undefined, eth);
    expect(picked?.isQoreX).toBe(false);
    expect(picked?.name).not.toBe('QoreX');
  });
});

describe('detectWalletName', () => {
  it('names MetaMask, Coinbase and generic wallets from their flags', () => {
    expect(detectWalletName({ isMetaMask: true })).toBe('MetaMask');
    expect(detectWalletName({ isCoinbaseWallet: true })).toBe('Coinbase Wallet');
    expect(detectWalletName({})).toBe('Wallet');
  });
});

describe('discoverWalletProvider — EIP-6963 request/response', () => {
  function fakeWindow(qorexProvider: EIP1193Provider): WindowLike {
    const listeners = new Map<string, Set<EventListener>>();
    return {
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type, fn) => { listeners.get(type)?.delete(fn); },
      dispatchEvent: (event) => {
        if (event.type === 'eip6963:requestProvider') {
          // A wallet answers the request by announcing itself.
          const announce = new CustomEvent('eip6963:announceProvider', {
            detail: { info: { uuid: 'qorex-1', name: 'QoreX', icon: '', rdns: QOREX_RDNS }, provider: qorexProvider },
          });
          listeners.get('eip6963:announceProvider')?.forEach((fn) => fn(announce));
        }
        return true;
      },
    };
  }

  it('finds QoreX from its announcement', async () => {
    const qorex = mockProvider();
    const picked = await discoverWalletProvider(fakeWindow(qorex), 10);
    expect(picked?.isQoreX).toBe(true);
    expect(picked?.source).toBe('eip6963-qorex');
  });

  it('returns null when no wallet answers', async () => {
    const picked = await discoverWalletProvider(fakeWindow(mockProvider()), 10);
    // The fake window above always answers with QoreX; a silent window:
    const silent: WindowLike = {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => true,
    };
    expect(await discoverWalletProvider(silent, 10)).toBeNull();
    expect(picked?.isQoreX).toBe(true);
  });

  it('finds QoreX injected late (poll-retry), and gives up after the timeout', async () => {
    const qorex = mockProvider();
    const listeners = new Map<string, Set<EventListener>>();
    const late: WindowLike = {
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type, fn) => { listeners.get(type)?.delete(fn); },
      dispatchEvent: (event) => {
        if (event.type === 'eip6963:requestProvider') {
          setTimeout(() => {
            const announce = new CustomEvent('eip6963:announceProvider', {
              detail: { info: { uuid: 'qorex-1', name: 'QoreX', icon: '', rdns: QOREX_RDNS }, provider: qorex },
            });
            listeners.get('eip6963:announceProvider')?.forEach((fn) => fn(announce));
          }, 300);
        }
        return true;
      },
    };
    await expect(discoverWalletProvider(late, 1500)).resolves.toMatchObject({ isQoreX: true, source: 'eip6963-qorex' });
    await expect(discoverWalletProvider(late, 50)).resolves.toBeNull();
  });
});

describe('ensureDianaChain', () => {
  it('is already ok on Diana (9800)', async () => {
    const p = mockProvider({ eth_chainId: '0x2648' });
    await expect(ensureDianaChain(p, false)).resolves.toEqual({ ok: true, chainId: 9800 });
    expect(p.calls.map((c) => c.method)).toEqual(['eth_chainId']);
  });

  it('never calls wallet_switchEthereumChain for QoreX — it reports the manual steps', async () => {
    const p = mockProvider({ eth_chainId: '0x1' });
    const check = await ensureDianaChain(p, true);
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.code).toBe('qorex-manual-switch');
      expect(check.message).toMatch(/tapping the version number.*7 times/i);
      expect(check.message).toMatch(/Switch to testnet \(diana\)/);
    }
    expect(p.calls.map((c) => c.method)).toEqual(['eth_chainId']);
  });

  it('switches a general wallet with wallet_switchEthereumChain', async () => {
    const p = mockProvider({
      eth_chainId: '0x2648',
      wallet_switchEthereumChain: null,
    });
    // First eth_chainId read returns mainnet, second (after switch) Diana.
    let reads = 0;
    p.request = (async ({ method, params }: { method: string; params?: unknown[] }) => {
      p.calls.push({ method, params });
      if (method === 'eth_chainId') return ['0x1', '0x2648'][reads++] as string;
      if (method === 'wallet_switchEthereumChain') return null;
      throw new Error(`unexpected ${method}`);
    }) as EIP1193Provider['request'];
    await expect(ensureDianaChain(p, false)).resolves.toEqual({ ok: true, chainId: 9800 });
    expect(p.calls.some((c) => c.method === 'wallet_switchEthereumChain')).toBe(true);
  });

  it('adds the Diana chain for a general wallet that does not know it (4902)', async () => {
    const err4902 = Object.assign(new Error('unknown chain'), { code: 4902 });
    let reads = 0;
    const p = mockProvider();
    p.request = (async ({ method, params }: { method: string; params?: unknown[] }) => {
      p.calls.push({ method, params });
      if (method === 'eth_chainId') return ['0x1', '0x2648'][reads++] as string;
      if (method === 'wallet_switchEthereumChain') throw err4902;
      if (method === 'wallet_addEthereumChain') {
        const chain = (params as { chainId: string }[])[0];
        expect(chain.chainId).toBe('0x2648');
        return null;
      }
      throw new Error(`unexpected ${method}`);
    }) as EIP1193Provider['request'];
    await expect(ensureDianaChain(p, false)).resolves.toEqual({ ok: true, chainId: 9800 });
  });

  it('reports a user refusal (4001) instead of throwing', async () => {
    const err4001 = Object.assign(new Error('user rejected'), { code: 4001 });
    const p = mockProvider({ eth_chainId: '0x1', wallet_switchEthereumChain: err4001 });
    const check = await ensureDianaChain(p, false);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.code).toBe('switch-refused');
  });
});

describe('human-language errors (never a raw code)', () => {
  it('a refusal (4001) says the user closed the wallet and nothing changed', () => {
    expect(providerErrorMessage({ code: 4001 })).toBe(WALLET_CLOSED_MESSAGE);
    expect(providerErrorMessage({ code: 4001, message: 'user rejected' })).toBe(WALLET_CLOSED_MESSAGE);
    expect(WALLET_CLOSED_MESSAGE).toBe('You closed the wallet without connecting. Nothing changed.');
    expect(SIGN_CLOSED_MESSAGE).toBe('You closed the wallet without signing. Nothing changed.');
  });
  it('a not-yet-supported build is explained, not quoted', () => {
    expect(providerErrorMessage(new Error('QoreX: signArbitrary not yet supported'))).toBe(NOT_SUPPORTED_YET_MESSAGE);
  });
  it('a connection failure carries the reason', () => {
    expect(providerErrorMessage(new Error('wallet is locked'))).toBe('wallet is locked');
  });
  it('an already-pending request (-32002, or the message) says where the wait is', () => {
    expect(providerErrorMessage({ code: -32002 })).toBe(CONNECT_ALREADY_PENDING_MESSAGE);
    expect(providerErrorMessage(new Error("Request of type 'wallet_requestPermissions' already pending for origin https://tillmark.vercel.app. Please wait."))).toBe(CONNECT_ALREADY_PENDING_MESSAGE);
  });
  it('a connect timeout surfaces the timeout message, not a raw error', () => {
    expect(providerErrorMessage(new Error(CONNECT_TIMEOUT_MESSAGE))).toBe(CONNECT_TIMEOUT_MESSAGE);
  });
});

describe('remembered connection (localStorage, no secret)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  function fakeStorage() {
    const store = new Map<string, string>();
    return {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      store,
    };
  }
  it('round-trips the wallet kind + address, and forgets on disconnect', () => {
    const storage = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    expect(readStoredConnection()).toBeNull();
    saveStoredConnection({ provider: mockProvider(), name: 'QoreX', source: 'eip6963-qorex', isQoreX: true }, QOREX_ADDR);
    const stored = readStoredConnection();
    expect(stored?.source).toBe('qorex');
    expect(stored?.address).toBe(QOREX_ADDR);
    expect(storage.store.get(WALLET_CONNECTION_KEY)).not.toContain('abandon');
    clearStoredConnection();
    expect(readStoredConnection()).toBeNull();
  });
  it('ignores a malformed stored value', () => {
    const storage = fakeStorage();
    storage.setItem(WALLET_CONNECTION_KEY, '{"source":"nope"}');
    vi.stubGlobal('localStorage', storage);
    expect(readStoredConnection()).toBeNull();
  });
});

describe('connectWallet', () => {
  it('throws the no-wallet error when nothing is discovered', async () => {
    // discoverWalletProvider reads the real window in vitest (no wallet),
    // so this exercises the real discovery path end to end.
    await expect(connectWallet()).rejects.toThrow(NO_WALLET_ERROR);
  });

  it('connects through a given provider and reads address + chain', async () => {
    const p = mockProvider({ eth_requestAccounts: [QOREX_ADDR], eth_chainId: '0x2648' });
    const connected = await connectWallet(p);
    expect(connected.address).toBe(QOREX_ADDR);
    expect(connected.chainId).toBe(9800);
  });

  it('times out instead of hanging forever when the wallet never answers (M14)', async () => {
    // A provider whose eth_requestAccounts never settles: the popup that
    // closed without resolving. The call must reject with the timeout
    // message in ~50ms, not hang.
    const hanging: EIP1193Provider = { request: () => new Promise(() => undefined) };
    await expect(connectWallet(hanging, 50)).rejects.toThrow(CONNECT_TIMEOUT_MESSAGE);
  });
});

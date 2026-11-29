import { describe, expect, it } from 'vitest';
import { byteHex, signaturePeaks } from '../signatureArt';

describe('signaturePeaks', () => {
  it('returns one height per column, in [0, 1], normalised to a max of 1', () => {
    const bytes = Uint8Array.from({ length: 4627 }, (_, i) => (i * 37 + 11) % 256);
    const peaks = signaturePeaks(bytes, 120);
    expect(peaks).toHaveLength(120);
    expect(Math.max(...peaks)).toBeCloseTo(1, 6);
    expect(Math.min(...peaks)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...peaks)).toBeLessThanOrEqual(1);
  });

  it('is deterministic: the same signature draws the same range', () => {
    const bytes = Uint8Array.from({ length: 1000 }, (_, i) => (i * 91) % 256);
    expect(signaturePeaks(bytes, 60)).toEqual(signaturePeaks(bytes, 60));
  });

  it('moves when a byte changes: the art is the signature, not decoration', () => {
    const a = new Uint8Array(1000).fill(40);
    const b = new Uint8Array(1000).fill(40);
    b[500] = 255;
    const pa = signaturePeaks(a, 60);
    const pb = signaturePeaks(b, 60);
    expect(pb.some((v, i) => Math.abs(v - pa[i]) > 0.01)).toBe(true);
  });

  it('smoothing tames noise: adjacent columns stay close', () => {
    const bytes = Uint8Array.from({ length: 2000 }, (_, i) => (i % 2 === 0 ? 0 : 255));
    const peaks = signaturePeaks(bytes, 100);
    const jumps = peaks.slice(1).map((v, i) => Math.abs(v - peaks[i]));
    expect(Math.max(...jumps)).toBeLessThan(0.6);
  });

  it('handles empty input and zero columns without throwing', () => {
    expect(signaturePeaks(new Uint8Array(0), 10)).toEqual(Array(10).fill(0));
    expect(signaturePeaks(new Uint8Array([1, 2, 3]), 0)).toEqual([]);
  });
});

describe('byteHex', () => {
  it('prints two lowercase hex chars and wraps past the end', () => {
    const bytes = new Uint8Array([0, 15, 255, 171]);
    expect(byteHex(bytes, 0)).toBe('00');
    expect(byteHex(bytes, 1)).toBe('0f');
    expect(byteHex(bytes, 2)).toBe('ff');
    expect(byteHex(bytes, 3)).toBe('ab');
    expect(byteHex(bytes, 7)).toBe('ab');
  });
});

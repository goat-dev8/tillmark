import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';
import { demoSignatureBytes } from '../lib/chain';
import { byteHex, signaturePeaks } from '../lib/signatureArt';

/**
 * The hero art, with Tillmark's identity: the real 4,627-byte ML-DSA-87
 * demo signature drawn as a mountain range — one peak per slice of the
 * signature, printed in the signature's own hex. The reference sites draw
 * their mountains in 0s and 1s; ours are drawn in signature bytes, so the
 * art is the product: change one byte and one peak moves (see
 * signatureArt.test.ts). Canvas at devicePixelRatio, so it is sharp at any
 * size — no raster image, nothing to pixelate at 4K. A slow scan line
 * crosses it (transform only; off with prefers-reduced-motion).
 */
export function SignatureLandscape() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const still = useReducedMotion();
  const bytesRef = useRef<Uint8Array>(demoSignatureBytes());

  useEffect(() => {
    const cv = cvRef.current;
    const wrap = wrapRef.current;
    if (!cv || !wrap) return;
    const ctx = cv.getContext('2d')!;
    const bytes = bytesRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const draw = () => {
      const r = wrap.getBoundingClientRect();
      const W = Math.max(1, r.width);
      const H = Math.max(1, r.height);
      cv.width = Math.max(1, W * dpr);
      cv.height = Math.max(1, H * dpr);
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const cols = Math.max(48, Math.min(160, Math.floor(W / 9)));
      const peaks = signaturePeaks(bytes, cols);
      const colW = W / cols;
      const glyph = Math.max(7, Math.min(9, colW - 1));
      ctx.font = `700 ${glyph}px "IBM Plex Mono", ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      const baseline = H - 2;
      const usable = H - 16;
      for (let c = 0; c < cols; c++) {
        const h = peaks[c];
        if (h <= 0.01) continue;
        const top = baseline - h * usable;
        const rows = Math.max(1, Math.floor((baseline - top) / (glyph + 1)));
        for (let row = 0; row < rows; row++) {
          const y = baseline - row * (glyph + 1);
          const idx = (c * 37 + row * 7) % bytes.length;
          // Summits are darkest; foothills fade into the paper.
          const alpha = 0.1 + 0.45 * (1 - y / H) * (0.4 + 0.6 * h);
          ctx.fillStyle = `rgba(11,107,75,${alpha.toFixed(3)})`;
          ctx.fillText(byteHex(bytes, idx), c * colW + colW / 2, y);
        }
      }
      ctx.fillStyle = 'rgba(11,107,75,0.28)';
      ctx.fillRect(0, baseline + 0.5, W, 1);
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  return (
    <figure className="tm-sigart" data-testid="signature-landscape" role="img"
      aria-label="The 4,627-byte demo signature drawn as a mountain range — each peak is the signature's bytes">
      <div className="tm-sigart__canvas" ref={wrapRef}>
        <canvas ref={cvRef} aria-hidden="true" />
        {!still && <span className="tm-sigart__scan" aria-hidden="true" />}
      </div>
      <figcaption className="tm-sigart__cap">
        4,627 signature bytes — the landscape of one signature. Every peak is the real demo signature, printed in its own hex.
      </figcaption>
    </figure>
  );
}

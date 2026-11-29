import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { demoSignatureBytes } from '../lib/chain';

/**
 * Receipt ByteField: the real 4,627-byte ML-DSA-87 signature rendered as
 * cells inside a paper receipt. Hover inspects one byte (byte # · 0xHEX);
 * hero scroll scatters the cells. Settles to an offscreen cache when idle.
 */
export function ByteField({ scatter = 0, className }: { scatter?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const [probe, setProbe] = useState<{ i: number; hex: string } | null>(null);
  const bytesRef = useRef<Uint8Array>(demoSignatureBytes());
  const scatterRef = useRef(scatter);
  scatterRef.current = scatter;

  useEffect(() => {
    const cv = ref.current;
    const wrap = wrapRef.current;
    if (!cv || !wrap) return;
    const ctx = cv.getContext('2d')!;
    const bytes = bytesRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const COLS = 64;
    const rows = Math.ceil(bytes.length / COLS);
    let W = 0, H = 0, raf = 0, visible = true, settled: HTMLCanvasElement | null = null;
    let hover = -1;
    const t0 = performance.now();

    const resize = () => {
      const r = wrap.getBoundingClientRect();
      W = r.width; H = r.height;
      cv.width = Math.max(1, W * dpr); cv.height = Math.max(1, H * dpr);
      cv.style.width = `${W}px`; cv.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      settled = null;
    };
    const cell = () => {
      const cw = W / COLS;
      const ch = Math.min(cw, H / rows);
      return { cw, ch, ox: 0, oy: (H - ch * rows) / 2 };
    };
    const draw = (now: number) => {
      const t = Math.min(1, (now - t0) / 900);
      const ease = 1 - Math.pow(1 - t, 4);
      const sc = still ? 0 : scatterRef.current;
      if (settled && t >= 1 && sc === 0 && hover < 0) {
        ctx.clearRect(0, 0, W, H);
        ctx.drawImage(settled, 0, 0, W, H);
        return;
      }
      ctx.clearRect(0, 0, W, H);
      const { cw, ch, oy } = cell();
      const cx = W / 2, cy = H / 2;
      for (let i = 0; i < bytes.length; i++) {
        const col = i % COLS, row = Math.floor(i / COLS);
        let x = col * cw + cw / 2, y = oy + row * ch + ch / 2;
        const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) || 1;
        const fly = (1 - ease) * 90;
        x += (dx / d) * fly + (dx / d) * sc * 160;
        y += (dy / d) * fly + (dy / d) * sc * 160;
        const b = bytes[i];
        const isHover = i === hover;
        const alpha = 0.25 + (b / 255) * 0.65;
        ctx.fillStyle = isHover ? '#0B6B4B' : `rgba(11,107,75,${alpha.toFixed(3)})`;
        // Dots are sized by the SMALLER pitch: sizing by the column pitch
        // alone made 6px squares on a 2.6px row pitch — solid vertical
        // bars instead of a byte grid.
        const s = isHover ? Math.max(cw, ch) * 1.5 : Math.max(1.2, Math.min(cw, ch) * 0.62);
        ctx.fillRect(x - s / 2, y - s / 2, s, s);
      }
      if (t >= 1 && sc === 0 && hover < 0 && !settled) {
        settled = document.createElement('canvas');
        settled.width = cv.width; settled.height = cv.height;
        settled.getContext('2d')!.drawImage(cv, 0, 0);
      }
    };
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible || document.hidden) return;
      draw(now);
      if (settled && scatterRef.current === 0 && hover < 0) { cancelAnimationFrame(raf); raf = 0; }
    };
    const wake = () => { if (!raf) raf = requestAnimationFrame(loop); };
    const onMove = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      const { cw, ch, oy } = cell();
      const col = Math.floor((e.clientX - r.left) / cw);
      const row = Math.floor((e.clientY - r.top - oy) / ch);
      const i = row * COLS + col;
      const next = col >= 0 && col < COLS && i >= 0 && i < bytes.length ? i : -1;
      if (next !== hover) {
        hover = next;
        setProbe(next >= 0 ? { i: next, hex: bytes[next].toString(16).padStart(2, '0') } : null);
        settled = null;
        wake();
      }
    };
    const onLeave = () => { hover = -1; setProbe(null); settled = null; wake(); };
    const ro = new ResizeObserver(() => { resize(); wake(); });
    ro.observe(wrap);
    resize();
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) wake(); });
    io.observe(cv);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerleave', onLeave);
    if (!still) raf = requestAnimationFrame(loop);
    else draw(performance.now());
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); cv.removeEventListener('pointermove', onMove); cv.removeEventListener('pointerleave', onLeave); };
  }, [still]);

  return (
    <div ref={wrapRef} className={className}>
      <canvas ref={ref} className="tm-bytefield" aria-label="Real ML-DSA-87 signature bytes, 4,627 bytes" role="img" />
      <div className="tm-bytefield__probe" aria-live="polite">
        {probe ? <>byte #{probe.i.toLocaleString()} · 0x{probe.hex.toUpperCase()}</> : <>4,627 bytes · hover to inspect a byte</>}
      </div>
    </div>
  );
}

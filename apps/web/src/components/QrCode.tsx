import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';

/** QR carries the invoice body + short URL only — the 4,627-byte signature
 *  does not fit in a QR (version 40-L holds ~2,953 bytes), so it is fetched
 *  from the server. */
export function QrCode({ value, size = 208 }: { value: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toCanvas(ref.current, value, { width: size, margin: 1, color: { dark: '#1B1815', light: '#FFFDF6' } })
      .catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [value, size]);
  if (error) return <p className="tm-notice" role="alert">QR could not be drawn: {error}</p>;
  return <canvas ref={ref} width={size} height={size} className="tm-qr" aria-label={`QR code for ${value}`} role="img" />;
}

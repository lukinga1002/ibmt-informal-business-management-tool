import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/**
 * A QR code drawn in the browser. The codes used to come from api.qrserver.com,
 * which sent every lease and certificate check link to a third party abroad
 * (PDPA s.31; triage 2026-12-18). Nothing leaves the page now.
 */
export default function QrImage({ value, size = 200, alt, className, width, height }) {
  const [src, setSrc] = useState('');

  useEffect(() => {
    let live = true;
    QRCode.toDataURL(value, { width: size, margin: 1 })
      .then((url) => live && setSrc(url))
      .catch(() => live && setSrc(''));
    return () => {
      live = false;
    };
  }, [value, size]);

  if (!src) return <span role="img" aria-label={alt} className={className} style={{ display: 'inline-block', width, height }} />;
  return <img src={src} alt={alt} width={width} height={height} className={className} />;
}

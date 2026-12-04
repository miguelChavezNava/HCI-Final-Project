import qrcode from "./vendor/qrcode.js";

/** Returns an SVG data URL for a QR code that encodes `text`. */
export function qrDataUrl(text: string, color = "#1f3b33"): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const svg = qr
    .createSvgTag({ cellSize: 8, margin: 2, scalable: true })
    .replace(/fill="black"/g, `fill="${color}"`);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

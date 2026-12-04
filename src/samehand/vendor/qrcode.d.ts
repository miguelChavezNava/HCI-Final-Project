declare const qrcode: (
  typeNumber: number,
  errorCorrectionLevel: "L" | "M" | "Q" | "H",
) => {
  addData(data: string, mode?: string): void;
  make(): void;
  createSvgTag(options: { cellSize?: number; margin?: number; scalable?: boolean }): string;
};
export default qrcode;

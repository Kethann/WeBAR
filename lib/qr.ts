"use client";
import QRCode from "qrcode";

/** High-DPI print-ready QR exports. 2048px PNG ≈ 7 cm at 750 dpi. */
export async function qrPng(text: string, size = 2048): Promise<string> {
  return QRCode.toDataURL(text, { width: size, margin: 2, errorCorrectionLevel: "H", color: { dark: "#000000", light: "#ffffff" } });
}

export async function qrSvg(text: string): Promise<string> {
  return QRCode.toString(text, { type: "svg", margin: 2, errorCorrectionLevel: "H" });
}

export async function qrPdf(text: string, title: string, subtitle: string): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a6", orientation: "portrait" });
  const png = await qrPng(text, 1600);
  const w = doc.internal.pageSize.getWidth();
  const side = 70;
  doc.setFontSize(14);
  doc.text(title, w / 2, 16, { align: "center", maxWidth: w - 16 });
  doc.addImage(png, "PNG", (w - side) / 2, 24, side, side);
  doc.setFontSize(9);
  doc.text(subtitle, w / 2, 24 + side + 8, { align: "center", maxWidth: w - 16 });
  return doc.output("blob");
}

export function downloadBlob(blob: Blob | string, filename: string) {
  const url = typeof blob === "string" ? blob : URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (typeof blob !== "string") setTimeout(() => URL.revokeObjectURL(url), 5000);
}

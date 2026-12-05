import type { Metadata } from "next";
import { QrScanner } from "@/components/qr-scanner";

export const metadata: Metadata = { title: "Scan" };

export default function ScanPage() {
  return <QrScanner />;
}

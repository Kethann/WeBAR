"use client";
import { Images, Plus, Radio, Settings, Wallet } from "lucide-react";
import { AppShell, type NavItem } from "@/components/app-shell";

const NAV: NavItem[] = [
  { href: "/studio", label: "Albums", icon: Images, exact: true },
  { href: "/studio/events", label: "Live", icon: Radio },
  { href: "/studio/projects/new", label: "New album", icon: Plus, primary: true },
  { href: "/studio/wallet", label: "Wallet", icon: Wallet },
  { href: "/studio/settings", label: "Settings", icon: Settings },
];

export function StudioShell(props: { brandName: string; logoUrl: string | null; subtitle: string; userLabel: string; children: React.ReactNode }) {
  return <AppShell nav={NAV} {...props} />;
}

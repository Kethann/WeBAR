"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LEGAL_LINKS } from "@/components/legal/legal-links";
import { cn } from "@/lib/utils";

export function LegalNav() {
  const path = usePathname();
  return (
    <nav aria-label="Pages" className="-mx-5 flex gap-1.5 overflow-x-auto px-5 pb-1 [scrollbar-width:none]">
      {LEGAL_LINKS.map((l) => {
        const on = path === l.href;
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={on ? "page" : undefined}
            className={cn("h-10 shrink-0 rounded-full px-4 text-sm font-semibold leading-10 transition active:scale-95", on ? "bg-white text-ink-950" : "bg-white/6 text-white/65 hover:bg-white/10 hover:text-white")}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}

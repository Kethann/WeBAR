import { cn } from "@/lib/utils";

type Tone = "neutral" | "good" | "warn" | "bad" | "brand";
const tones: Record<Tone, string> = {
  neutral: "bg-white/[0.06] text-white/75 ring-white/10",
  good: "bg-emerald-400/10 text-emerald-200 ring-emerald-400/20",
  warn: "bg-amber-400/10 text-amber-200 ring-amber-400/20",
  bad: "bg-rose-500/10 text-rose-200 ring-rose-400/25",
  brand: "bg-brand-gradient text-on-brand ring-transparent",
};
const dots: Partial<Record<Tone, string>> = { good: "bg-emerald-400", warn: "bg-amber-400", bad: "bg-rose-400" };

export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset", tones[tone], className)}>
      {dots[tone] ? <span className={cn("h-1.5 w-1.5 rounded-full", dots[tone])} /> : null}
      {children}
    </span>
  );
}

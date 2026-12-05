import { formatGb, usageLevel, usagePercent } from "@/lib/billing";
import { cn } from "@/lib/utils";
import { Badge } from "./badge";

const barColor = {
  ok: "bg-brand-gradient",
  warn: "bg-gradient-to-r from-amber-400 to-orange-500",
  critical: "bg-gradient-to-r from-orange-500 to-rose-500",
  full: "bg-rose-500",
};

export function StorageMeter({ used, limit, compact, className }: { used: number; limit: number; compact?: boolean; className?: string }) {
  const pct = usagePercent(used, limit);
  const level = usageLevel(pct);
  return (
    <div className={cn("w-full", className)}>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className={cn("font-bold tabular-nums", compact ? "text-sm" : "text-2xl")}>
          {formatGb(used)} <span className="font-medium text-white/50">/ {formatGb(limit)} GB</span>
        </span>
        {level === "warn" ? <Badge tone="warn">80% used</Badge> : null}
        {level === "critical" ? <Badge tone="bad">95% used</Badge> : null}
        {level === "full" ? <Badge tone="bad">Full</Badge> : null}
        {level === "ok" && !compact ? <span className="text-xs text-white/50">{pct}% used</span> : null}
      </div>
      <div
        className={cn("w-full overflow-hidden rounded-full bg-white/10", compact ? "h-1.5" : "h-2.5")}
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Storage used"
      >
        <div className={cn("h-full rounded-full transition-[width] duration-500", barColor[level])} style={{ width: `${Math.max(pct, 1.5)}%` }} />
      </div>
    </div>
  );
}

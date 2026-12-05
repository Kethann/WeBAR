import Link from "next/link";
import { ScanLine, Sparkles, UserRound } from "lucide-react";
import { LegalFooter } from "@/components/legal/legal-links";
import { ButtonLink } from "@/components/ui/button";
import { RecentAlbums } from "@/components/recent-albums";
import { IS_LOCAL } from "@/lib/config";
import { one } from "@/lib/db";

async function sampleProjectId(): Promise<string | null> {
  const fromEnv = process.env.NEXT_PUBLIC_SAMPLE_PROJECT_ID;
  if (fromEnv) return fromEnv;
  if (!IS_LOCAL) return null;
  // Local mode: use the newest published album as the sample.
  const row = await one<{ id: string }>("select id from public.projects where status = 'published' order by updated_at desc limit 1").catch(() => null);
  return row?.id ?? null;
}

export default async function GuestHome() {
  const sample = await sampleProjectId();
  return (
    <div className="relative mx-auto flex min-h-dvh max-w-lg flex-col px-5 pb-8 safe-top">
      <header className="flex items-center justify-between py-2">
        <div className="flex items-center gap-2">
          <div className="bg-brand-gradient text-on-brand grid h-9 w-9 place-items-center rounded-xl text-sm font-extrabold">AR</div>
          <span className="text-sm font-bold">Living Albums</span>
        </div>
        <Link href="/login" className="flex h-10 items-center gap-1.5 rounded-full bg-white/8 px-3.5 text-xs font-semibold text-white/75 hover:bg-white/12">
          <UserRound className="h-3.5 w-3.5" /> Creator login
        </Link>
      </header>

      <section className="mt-10 flex-1">
        <p className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-white/8 px-3 py-1.5 text-xs font-semibold text-white/75">
          <Sparkles className="h-3.5 w-3.5 text-[var(--brand)]" /> No app login needed
        </p>
        <h1 className="text-[44px] font-extrabold leading-[1.02] tracking-tight">
          Scan.
          <br />
          <span className="italic text-brand-gradient">Watch.</span>
          <br />
          Relive.
        </h1>
        <p className="mt-4 max-w-xs text-[15px] leading-relaxed text-white/60">
          Point your camera at the QR code in your album, then at any photo — and watch the moment come alive.
        </p>

        <div className="mt-8">
          <RecentAlbums />
        </div>
      </section>

      <div className="space-y-3">
        <ButtonLink href="/scan" size="lg" className="w-full text-[17px]">
          <ScanLine className="h-5 w-5" /> Scan album QR code
        </ButtonLink>
        {sample ? (
          <ButtonLink href={`/v/${sample}`} variant="glass" size="md" className="w-full">
            Try a sample album
          </ButtonLink>
        ) : null}
      </div>
      <LegalFooter className="mt-8" />
    </div>
  );
}

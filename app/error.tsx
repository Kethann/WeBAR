"use client";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { reportTelemetry } from "@/lib/telemetry-client";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => reportTelemetry("page_error", `${error.message} ${error.digest ?? ""}`), [error]);
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-xl font-bold">Something went wrong</h1>
      <p className="max-w-xs text-sm text-white/60">Please try again. If it keeps happening, reload the page.</p>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}

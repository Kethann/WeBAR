"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { Camera, Loader2, ShieldCheck } from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import type { Person } from "@/lib/people";

/** Guests take a selfie; we show the photos they're in. The selfie is matched in memory and never stored. */
export function SelfieSheet({ eventId, open, onClose, onFound }: { eventId: string; open: boolean; onClose: () => void; onFound: (p: Person) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [miss, setMiss] = useState<string | null>(null);

  async function send(file: File) {
    setMiss(null);
    setPreview(URL.createObjectURL(file));
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("selfie", file);
      const res = await fetch(`/api/events/${eventId}/selfie`, { method: "POST", body: fd });
      const body = (await res.json()) as { person?: Person | null; reason?: string; error?: string };
      if (!res.ok) return toast(body.error ?? "Couldn't search right now.", "error");
      if (body.person) {
        onFound(body.person);
        onClose();
        return;
      }
      setMiss(
        body.reason === "no_face"
          ? "We couldn't see a face. Try again facing the camera in good light."
          : "No photos of you yet. New photos are checked as they arrive — try again a little later.",
      );
    } catch {
      toast("No connection. Try again.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={() => {
        setPreview(null);
        setMiss(null);
        onClose();
      }}
      title="Find photos of me"
    >
      <div className="space-y-4 text-center">
        <div className="mx-auto grid h-40 w-40 place-items-center overflow-hidden rounded-full bg-white/[0.06] ring-1 ring-white/10">
          {preview ? <img src={preview} alt="" className="h-full w-full object-cover" /> : <Camera className="h-10 w-10 text-white/50" />}
        </div>
        {miss ? <p className="text-sm text-amber-200">{miss}</p> : <p className="text-sm text-white/60">Take a quick selfie. We&apos;ll show every photo you appear in.</p>}
        <input
          ref={input}
          type="file"
          accept="image/*"
          capture="user"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void send(f);
          }}
        />
        <button
          disabled={busy}
          onClick={() => input.current?.click()}
          className="bg-brand-gradient text-on-brand flex h-14 w-full items-center justify-center gap-2 rounded-2xl font-semibold disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Camera className="h-5 w-5" />} {busy ? "Looking for you…" : preview ? "Try another selfie" : "Take a selfie"}
        </button>
        <p className="flex items-center justify-center gap-1.5 text-xs text-white/45">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          <span>
            Used once to find your photos, never saved.{" "}
            <Link href="/privacy#faces" target="_blank" className="underline underline-offset-2 hover:text-white/80">
              Privacy
            </Link>
          </span>
        </p>
      </div>
    </Sheet>
  );
}

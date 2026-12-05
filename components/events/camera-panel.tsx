"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Camera, Copy, Eye, EyeOff, KeyRound, Link2, Server, Unplug } from "lucide-react";
import { disconnectCamera, pairCamera, resetFtpPassword, revealFtpPassword } from "@/app/studio/events/actions";
import { Button } from "@/components/ui/button";
import { Card, SectionTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

export interface DeviceRow {
  id: string;
  camera_label: string | null;
  last_seen_at: string | null;
  last_upload_at: string | null;
  created_at: string;
  uploads: number;
}

const ONLINE_MS = 2 * 60 * 1000;

function ago(iso: string | null, now: number): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function PairBox({ eventId, disabled }: { eventId: string; disabled: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const r = await pairCamera(eventId, code, label);
      if (!r.ok) return toast(r.error, "error");
      toast("Camera connected. Photos will appear here as they're shot.");
      setCode("");
      setLabel("");
      router.refresh();
    });
  }

  return (
    <Card>
      <SectionTitle title="Pair a camera" hint="Enter the code shown in the camera app" />
      <form onSubmit={submit} className="space-y-3">
        <Input
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          placeholder="••••••"
          aria-label="6-digit pairing code"
          className="h-16 text-center font-mono text-3xl tracking-[0.5em]"
          disabled={disabled}
        />
        <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder="Camera name (e.g. Canon R6 · Main)" aria-label="Camera name" disabled={disabled} />
        <Button type="submit" className="w-full" loading={pending} disabled={disabled || code.length !== 6}>
          <Link2 className="h-4 w-4" /> Connect camera
        </Button>
      </form>
    </Card>
  );
}

export function CameraList({ eventId, devices }: { eventId: string; devices: DeviceRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  return (
    <Card>
      <SectionTitle title="Cameras" hint={devices.length ? undefined : "No camera paired yet."} />
      <ul className="space-y-2">
        {devices.map((d) => {
          const online = !!d.last_seen_at && now - new Date(d.last_seen_at).getTime() < ONLINE_MS;
          return (
            <li key={d.id} className="flex items-center gap-3 rounded-2xl bg-white/5 px-3 py-2.5">
              <div className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/8">
                <Camera className="h-5 w-5" />
                <span className={cn("absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full ring-2 ring-ink-950", online ? "bg-emerald-400" : "bg-white/30")} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{d.camera_label || "Camera"}</p>
                <p className="truncate text-xs text-white/50" suppressHydrationWarning>
                  {online ? "Online" : `Last seen ${ago(d.last_seen_at, now)}`} · {d.uploads} photos
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                loading={pending && busyId === d.id}
                onClick={() => {
                  if (!confirm(`Disconnect ${d.camera_label || "this camera"}? It will stop sending photos.`)) return;
                  setBusyId(d.id);
                  start(async () => {
                    const r = await disconnectCamera(eventId, d.id);
                    if (!r.ok) toast(r.error, "error");
                    else toast("Camera disconnected.");
                    router.refresh();
                  });
                }}
              >
                <Unplug className="h-4 w-4" /> Disconnect
              </Button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function FtpCard({ eventId, host, port, username, isOwner }: { eventId: string; host: string | null; port: number; username: string; isOwner: boolean }) {
  const toast = useToast();
  const [password, setPassword] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const [pending, start] = useTransition();
  const server = host ?? (typeof window !== "undefined" ? window.location.hostname : "localhost");

  async function getPassword(): Promise<string | null> {
    if (password) return password;
    const r = await revealFtpPassword(eventId);
    if (!r.ok) {
      toast(r.error, "error");
      return null;
    }
    setPassword(r.data.password);
    return r.data.password;
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${what} copied`);
    } catch {
      toast("Couldn't copy. Select the text and copy it manually.", "error");
    }
  }

  const rows: [string, string][] = [
    ["Server", server],
    ["Port", String(port)],
    ["Username", username],
  ];

  return (
    <Card>
      <SectionTitle title="Camera FTP" hint="Passive mode · folder /" />
      <dl className="space-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between gap-3 rounded-xl bg-white/5 px-3 py-2">
            <dt className="text-white/55">{k}</dt>
            <dd className="flex min-w-0 items-center gap-1 font-mono">
              <span className="truncate">{v}</span>
              <button onClick={() => void copy(v, k)} className="hit relative grid h-8 w-8 shrink-0 place-items-center rounded-full transition active:scale-90 hover:bg-white/10" aria-label={`Copy ${k}`}>
                <Copy className="h-3.5 w-3.5" />
              </button>
            </dd>
          </div>
        ))}
        <div className="flex items-center justify-between gap-3 rounded-xl bg-white/5 px-3 py-2">
          <dt className="text-white/55">Password</dt>
          <dd className="flex items-center gap-1 font-mono">
            <span>{show && password ? password : "••••••••••"}</span>
            <button
              onClick={() =>
                start(async () => {
                  if (show) return setShow(false);
                  if (await getPassword()) setShow(true);
                })
              }
              className="hit relative grid h-8 w-8 place-items-center rounded-full transition active:scale-90 hover:bg-white/10"
              aria-label={show ? "Hide password" : "Show password"}
            >
              {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </dd>
        </div>
      </dl>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button
          variant="glass"
          size="sm"
          loading={pending}
          onClick={() =>
            start(async () => {
              const pw = await getPassword();
              if (pw) await copy(`Server: ${server}\nPort: ${port}\nUser: ${username}\nPassword: ${pw}\nMode: Passive\nFolder: /`, "FTP settings");
            })
          }
        >
          <Server className="h-4 w-4" /> Copy config
        </Button>
        {isOwner ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (!confirm("Make a new FTP password? Cameras using the old one must be updated.")) return;
              start(async () => {
                const r = await resetFtpPassword(eventId);
                if (!r.ok) return toast(r.error, "error");
                setPassword(r.data.password);
                setShow(true);
                toast("New FTP password created.");
              });
            }}
          >
            <KeyRound className="h-4 w-4" /> New password
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

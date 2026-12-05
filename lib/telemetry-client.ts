"use client";
/** Fire-and-forget client telemetry (camera/WebGL errors by device). Never throws. */
export function reportTelemetry(kind: string, message: string, projectId?: string | null, meta?: Record<string, string | number | boolean | null>) {
  try {
    const body = JSON.stringify({ kind, message: message.slice(0, 1900), projectId: projectId ?? null, meta });
    if (navigator.sendBeacon) navigator.sendBeacon("/api/telemetry", new Blob([body], { type: "application/json" }));
    else void fetch("/api/telemetry", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true });
  } catch {
    /* telemetry must never break the experience */
  }
}

export function track(projectId: string, kind: "scan" | "cta") {
  try {
    const body = JSON.stringify({ projectId, kind });
    if (navigator.sendBeacon) navigator.sendBeacon("/api/track", new Blob([body], { type: "application/json" }));
    else void fetch("/api/track", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true });
  } catch {
    /* ignore */
  }
}

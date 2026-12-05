"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Inside the Capacitor app: open Universal Links / App Links in-app instead of the browser. */
export function NativeBridge() {
  const router = useRouter();
  useEffect(() => {
    let remove: (() => void) | undefined;
    (async () => {
      const { Capacitor } = await import("@capacitor/core");
      if (!Capacitor.isNativePlatform()) return;
      const { App } = await import("@capacitor/app");
      const handle = await App.addListener("appUrlOpen", ({ url }) => {
        try {
          const u = new URL(url);
          router.push(`${u.pathname}${u.search}`);
        } catch {
          /* ignore malformed links */
        }
      });
      const back = await App.addListener("backButton", ({ canGoBack }) => {
        if (canGoBack) window.history.back();
        else void App.minimizeApp();
      });
      remove = () => {
        void handle.remove();
        void back.remove();
      };
    })();
    return () => remove?.();
  }, [router]);
  return null;
}

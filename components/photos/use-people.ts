"use client";
import { useCallback, useEffect, useState } from "react";
import type { IndexProgress, Person } from "@/lib/people";

/** People of an event; refreshes every 15 s while faces are still being found. */
export function usePeople(eventId: string) {
  const [people, setPeople] = useState<Person[]>([]);
  const [progress, setProgress] = useState<IndexProgress | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let alive = true;
    fetch(`/api/events/${eventId}/people`)
      .then((r) => (r.ok ? (r.json() as Promise<{ people: Person[]; progress: IndexProgress }>) : null))
      .then((b) => {
        if (!alive || !b) return;
        setPeople(b.people);
        setProgress(b.progress);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [eventId, tick]);

  const indexing = !!progress && progress.done < progress.total;
  useEffect(() => {
    if (!indexing) return;
    const t = setInterval(refresh, 15_000);
    return () => clearInterval(t);
  }, [indexing, refresh]);

  return { people, progress, refresh, setPeople };
}

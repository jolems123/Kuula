import { useCallback, useEffect, useRef, useState } from "react";
import { useNav } from "../nav";
import { messageOf } from "./api";

/**
 * Loads a screen's data each time it is opened, on pull-to-refresh, and every `poll` ms while
 * it is on screen. A failed refresh keeps the last confirmed information and says so.
 */
export function useLoad<R>(load: () => Promise<R>, { poll, fallback = "Could not reach Kuula servers. Try again." }: { poll?: number | false; fallback?: string } = {}) {
  const nav = useNav();
  const [data, setData] = useState<R | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(load); latest.current = load;
  const run = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++run.current;
    try { const next = await latest.current(); if (mine === run.current) { setData(next); setError(""); } }
    catch (e) { if (mine === run.current) setError(messageOf(e, fallback)); }
  }, [fallback]);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => { void reload(); clearInterval(timer); if (poll) timer = setInterval(() => { void reload(); }, poll); };
    start();
    let first = true;
    const stops = [nav.addListener("focus", () => { if (!first) start(); first = false; }), nav.addListener("blur", () => { first = false; clearInterval(timer); })];
    return () => { run.current += 1; clearInterval(timer); stops.forEach((stop) => stop()); };
  }, [reload, poll]);
  const refresh = useCallback(() => { setRefreshing(true); void reload().finally(() => setRefreshing(false)); }, [reload]);
  return { data, setData, error, loading: data === null && !error, refreshing, refresh, reload };
}

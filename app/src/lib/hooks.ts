import { useEffect, useState, useCallback } from "preact/hooks";

// ---------- hash router (works on any static host, no rewrites) ----------

export type Route =
  | { name: "home" }
  | { name: "score"; address?: string }
  | { name: "pool" }
  | { name: "run" }
  | { name: "borrow" }
  | { name: "lend" }
  | { name: "start" };

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  switch (parts[0]) {
    case "score":
      return { name: "score", address: parts[1] ? decodeURIComponent(parts[1]) : undefined };
    case "pool":
      return { name: "pool" };
    case "run":
      return { name: "run" };
    case "borrow":
      return { name: "borrow" };
    case "lend":
      return { name: "lend" };
    case "start":
      return { name: "start" };
    default:
      return { name: "home" };
  }
}

export const href = (r: Route): string => {
  const q = typeof window !== "undefined" ? window.location.search : "";
  const base = `${q}#/`;
  switch (r.name) {
    case "home":
      return base;
    case "score":
      return r.address ? `${base}score/${encodeURIComponent(r.address)}` : `${base}score`;
    default:
      return `${base}${r.name}`;
  }
};

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parseHash(window.location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export const go = (r: Route) => {
  window.location.hash = href(r).split("#")[1] ?? "/";
};

// ---------- async data ----------

export type Async<T> =
  | { state: "loading"; data?: undefined; error?: undefined }
  | { state: "ok"; data: T; error?: undefined }
  | { state: "error"; data?: undefined; error: Error };

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): Async<T> & { reload: () => void } {
  const [s, set] = useState<Async<T>>({ state: "loading" });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    set({ state: "loading" });
    fn().then(
      (data) => live && set({ state: "ok", data }),
      (error: Error) => live && set({ state: "error", error }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  return { ...s, reload };
}

/** Re-render every `ms` (for countdowns). */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

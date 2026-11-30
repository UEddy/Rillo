import { useEffect, useState, useCallback, useRef } from "preact/hooks";

// ---------- router: real query URLs (?v=pool, ?v=score&a=me1…) on one static file ----------
// Works on any static host with no rewrites, and every screen has a URL a
// person can share. Links are plain <a href="?v=…">; clicks on them are
// handled in the page with history.pushState. Old #/ links still open.

export type Route =
  | { name: "home" }
  | { name: "score"; address?: string }
  | { name: "pool" }
  | { name: "run" }
  | { name: "borrow" }
  | { name: "lend" }
  | { name: "start" }
  | { name: "faq" };

const NAMES = ["score", "pool", "run", "borrow", "lend", "start", "faq"] as const;

function fromParts(v: string | null | undefined, a: string | null | undefined): Route {
  const name = NAMES.find((n) => n === v);
  if (!name) return { name: "home" };
  if (name === "score") return { name, address: a || undefined };
  return { name } as Route;
}

/** The legacy hash form: #/score/me1… */
export function parseHash(hash: string): Route | null {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (!hash.startsWith("#/")) return null;
  return fromParts(parts[0], parts[1] ? decodeURIComponent(parts[1]) : undefined);
}

export function parseLocation(loc: Location = window.location): Route {
  const legacy = parseHash(loc.hash);
  if (legacy) return legacy;
  const q = new URLSearchParams(loc.search);
  return fromParts(q.get("v"), q.get("a"));
}

export const href = (r: Route): string => {
  const q = new URLSearchParams();
  if (r.name !== "home") q.set("v", r.name);
  if (r.name === "score" && r.address) q.set("a", r.address);
  // keep the sample-data switch while moving around
  try {
    if (new URLSearchParams(window.location.search).get("mock") === "1") q.set("mock", "1");
  } catch {
    /* no window */
  }
  const s = q.toString();
  return s ? `?${s}` : "./";
};

const ROUTE_EVENT = "rillo:route";

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseLocation());
  useEffect(() => {
    // an old #/ link: move it to the real URL once
    const legacy = parseHash(window.location.hash);
    if (legacy) history.replaceState(null, "", href(legacy));
    const on = () => setRoute(parseLocation());
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element).closest?.("a");
      if (!a || a.target || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      // protocol + host rather than origin: a page loaded from a file (the ME Pass zip) has
      // an opaque origin, and its own links must still route in the page
      const here = window.location;
      if (url.protocol !== here.protocol || url.host !== here.host || url.pathname !== here.pathname || url.hash) return;
      e.preventDefault();
      if (url.search !== window.location.search) {
        history.pushState(null, "", url.search || window.location.pathname);
        window.scrollTo(0, 0);
      }
      on();
    };
    window.addEventListener("popstate", on);
    window.addEventListener(ROUTE_EVENT, on);
    document.addEventListener("click", click);
    return () => {
      window.removeEventListener("popstate", on);
      window.removeEventListener(ROUTE_EVENT, on);
      document.removeEventListener("click", click);
    };
  }, []);
  return route;
}

export const go = (r: Route) => {
  history.pushState(null, "", href(r));
  window.scrollTo(0, 0);
  window.dispatchEvent(new Event(ROUTE_EVENT));
};

// ---------- async data ----------

export type Async<T> =
  | { state: "loading"; data?: T; error?: undefined }
  | { state: "ok"; data: T; error?: undefined }
  | { state: "error"; data?: undefined; error: Error };

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): Async<T> & { reload: () => void } {
  const [s, set] = useState<Async<T>>({ state: "loading" });
  const [n, setN] = useState(0);
  const lastN = useRef(0);
  useEffect(() => {
    let live = true;
    // a reload keeps what's on screen until the new read lands; new deps start clean
    const isReload = n !== lastN.current;
    lastN.current = n;
    set((prev) => (isReload && prev.state === "ok" ? { state: "loading", data: prev.data } : { state: "loading" }));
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

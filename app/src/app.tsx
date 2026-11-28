import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentType } from "preact";
import { api } from "./contract/api";
import { useRoute, href, useAsync, useNow, type Route } from "./lib/hooks";
import { relative } from "./lib/format";
import { Mark, IScore, IPool, IRun, IBorrow, ILend } from "./components/icons";
import { Home } from "./screens/Home";
import { Score } from "./screens/Score";
import { Pool } from "./screens/Pool";
import { Run } from "./screens/Run";
import { Start } from "./screens/Start";
import { Loading } from "./components/ui";

// Wallet screens load on demand, so first paint carries no signing code.
function lazyScreen(load: () => Promise<{ default: ComponentType }>) {
  let Comp: ComponentType | null = null;
  return function Lazy() {
    const [, force] = useState(0);
    const [err, setErr] = useState<string>("");
    useEffect(() => {
      if (!Comp)
        load().then(
          (m) => {
            Comp = m.default;
            force((x) => x + 1);
          },
          () => setErr("This part of Rillo didn't load. Check your connection and reload the page."),
        );
    }, []);
    if (err) return <p class="bad section">{err}</p>;
    return Comp ? <Comp /> : <section class="section"><Loading what="the wallet screen" /></section>;
  };
}
const Borrow = lazyScreen(() => import("./screens/Borrow"));
const Lend = lazyScreen(() => import("./screens/Lend"));

const NAV: { r: Route; label: string; Icon: (p: { title?: string }) => preact.JSX.Element }[] = [
  { r: { name: "score" }, label: "Score", Icon: IScore },
  { r: { name: "pool" }, label: "Pool", Icon: IPool },
  { r: { name: "run" }, label: "Run", Icon: IRun },
  { r: { name: "borrow" }, label: "Borrow", Icon: IBorrow },
  { r: { name: "lend" }, label: "Lend", Icon: ILend },
];

function NetLine() {
  const a = api();
  const b = useAsync(() => a.block(), []);
  const now = useNow(5000);
  if (a.mock) return null;
  return (
    <p class="netline" aria-live="off">
      <b>TESTNET</b>
      <br />
      {b.state === "ok" ? `block ${b.data.height.toLocaleString("en-US")} · ${relative(b.data.timeMs, now)}` : b.state === "loading" ? "connecting…" : "offline"}
    </p>
  );
}

export function App() {
  const route = useRoute();
  const a = api();
  const mainRef = useRef<HTMLElement>(null);

  // On navigation (not on first load), move focus to the new page's heading for
  // keyboard and screen-reader users. First load keeps the browser's natural
  // order, so the first Tab reaches "Skip to content".
  const firstRoute = useRef(true);
  useEffect(() => {
    if (firstRoute.current) {
      firstRoute.current = false;
    } else {
      const h = mainRef.current?.querySelector("h1");
      if (h) {
        h.setAttribute("tabindex", "-1");
        (h as HTMLElement).focus({ preventScroll: true });
      }
    }
    const titles: Record<string, string> = {
      home: "Rillo · credit that belongs to you",
      score: "Credit score · Rillo",
      pool: "The pool · Rillo",
      run: "The recorded run · Rillo",
      borrow: "Borrow · Rillo",
      lend: "Lend · Rillo",
      start: "Get a testnet ME ID · Rillo",
    };
    document.title = titles[route.name];
  }, [route]);

  const active = (r: Route) => r.name === route.name;
  return (
    <>
      <a class="skip" href="#main" onClick={(e) => (e.preventDefault(), mainRef.current?.focus())}>
        Skip to content
      </a>
      {a.mock && (
        <aside class="mockbar" aria-label="About this data">
          <b>Mock data.</b> The demo contract isn't deployed yet, so these figures are samples in the contract's exact format, not chain
          data. Nothing can be signed.
        </aside>
      )}
      <div class="topwrap">
        <header class="top">
          <a class="brand" href={href({ name: "home" })} aria-label="Rillo, home">
            <Mark />
            Rillo
          </a>
          <nav class="nav" aria-label="Main">
            {NAV.map(({ r, label, Icon }) => (
              <a href={href(r)} aria-current={active(r) ? "page" : undefined}>
                <Icon />
                <span>{label}</span>
              </a>
            ))}
          </nav>
          <NetLine />
        </header>
      </div>
      <main id="main" ref={mainRef} tabIndex={-1}>
        {route.name === "home" && <Home />}
        {route.name === "score" && <Score address={route.address} />}
        {route.name === "pool" && <Pool />}
        {route.name === "run" && <Run />}
        {route.name === "borrow" && <Borrow />}
        {route.name === "lend" && <Lend />}
        {route.name === "start" && <Start />}
      </main>
      <footer class="small muted" style={{ maxWidth: "var(--measure)", margin: "0 auto", padding: "0 var(--gutter) 120px" }}>
        <p>
          Rillo is unaudited and runs on ME Hub testnet. Test MEC has no value. Read-only: this page never asks for a recovery phrase.
        </p>
      </footer>
    </>
  );
}

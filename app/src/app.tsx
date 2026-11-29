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
import { Loading, MockTag } from "./components/ui";

// Wallet screens load on demand, so first paint carries no signing code.
function lazyScreen(load: () => Promise<{ default: ComponentType }>, title: string, lede: string) {
  let Comp: ComponentType | null = null;
  return function Lazy() {
    const head = (
      <section class="section">
        <h1>
          {title}
          {api().mock && <MockTag />}
        </h1>
        <p class="lede">{lede}</p>
      </section>
    );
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
    return (
      <>
        {head}
        {err ? (
          <p class="bad section">{err}</p>
        ) : Comp ? (
          <Comp />
        ) : (
          <section class="section">
            <Loading what="the wallet screen" />
          </section>
        )}
      </>
    );
  };
}
const Borrow = lazyScreen(() => import("./screens/Borrow"), "Borrow", "Borrow against your ME ID, repay, and manage what your AI agents can borrow for you.");
const Lend = lazyScreen(
  () => import("./screens/Lend"),
  "Lend",
  "Put MEC into the senior or the first-loss layer and earn from every loan's fee. No ME ID needed to lend.",
);

const NAV: { r: Route; label: string; Icon: (p: { title?: string }) => preact.JSX.Element }[] = [
  { r: { name: "score" }, label: "Score", Icon: IScore },
  { r: { name: "pool" }, label: "Pool", Icon: IPool },
  { r: { name: "run" }, label: "Run", Icon: IRun },
  { r: { name: "borrow" }, label: "Borrow", Icon: IBorrow },
  { r: { name: "lend" }, label: "Lend", Icon: ILend },
];

const SAMPLE_MADE = new Date();

/** Where the numbers come from, in the same place in both modes. */
function Status() {
  const a = api();
  const b = useAsync(() => (a.mock ? Promise.resolve(null) : a.block()), []);
  const now = useNow(15000);
  if (a.mock)
    return (
      <p class="status">
        <b class="sample">SAMPLE DATA</b>
        <br />
        made {SAMPLE_MADE.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}, not from the chain
      </p>
    );
  return (
    <p class="status">
      <b class="live">LIVE · TESTNET</b>
      <br />
      {b.state === "ok" && b.data ? `block ${b.data.height.toLocaleString("en-US")} · ${relative(b.data.timeMs, now)}` : b.state === "loading" ? "connecting…" : "node not answering"}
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
          <b>Sample data.</b> The contract isn't deployed yet, so nothing here is on chain and nothing can be signed.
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
          <Status />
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
          Rillo is unaudited and runs on ME Hub testnet. Test MEC has no value. Rillo never asks for your recovery phrase.
        </p>
      </footer>
    </>
  );
}

import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import BorrowBody from "./screens/Borrow";
import LendBody from "./screens/Lend";
import { api } from "./contract/api";
import { useRoute, href, useAsync, useNow, type Route } from "./lib/hooks";
import { relative, shortAddr } from "./lib/format";
import { useConnectedAddress } from "./wallet/flow";
import { ME_SITE, REPO } from "./config";
import { Lockup } from "./components/brand";
import { Emblem } from "./components/motifs";
import { Addr } from "./components/ui";
import { Home, Lookup, Tries } from "./screens/Home";
import { Score } from "./screens/Score";
import { Pool } from "./screens/Pool";
import { Run } from "./screens/Run";
import { Start } from "./screens/Start";
import { Faq } from "./screens/Faq";
import { MEPASS, MePassHome, MePassStart, ReadOnly, useExternalLinks } from "./mepass/MePass";

// Borrow and Lend ship in the main bundle (about 10 KB gzip): loading them on
// demand cost a whole round trip before the account showed. The transaction
// encoding they use (wallet/tx.ts, 17 KB) still loads only when it's needed.
function Screen({ title, lede, children }: { title: string; lede: string; children: ComponentChildren }) {
  return (
    <div class="page">
      <div class="wrap">
        <h1>{title}</h1>
        <p class="lead" style={{ marginTop: 12 }}>
          {lede}
        </p>
        <div style={{ marginTop: 40 }}>{children}</div>
      </div>
    </div>
  );
}

const NAV: { r: Route; label: string }[] = ([
  { r: { name: "pool" }, label: "Pool" },
  { r: { name: "run" }, label: "Run" },
  { r: { name: "borrow" }, label: "Borrow" },
  { r: { name: "lend" }, label: "Lend" },
  { r: { name: "faq" }, label: "FAQ" },
  // the mini-app is read-only: no Borrow or Lend in its menus (MINIAPP.md)
] as { r: Route; label: string }[]).filter(({ r }) => !MEPASS || (r.name !== "borrow" && r.name !== "lend"));

const TITLES: Record<Route["name"], string> = {
  home: "Rillo: credit for verified people on ME Network",
  score: "Rillo score · Rillo",
  pool: "Pool · Rillo",
  run: "Recorded run · Rillo",
  borrow: "Borrow · Rillo",
  lend: "Lend · Rillo",
  start: "Get a testnet ME ID · Rillo",
  faq: "Questions · Rillo",
};

/** Where the numbers come from: sample data, or the live chain with its latest block. */
function Status() {
  const a = api();
  const b = useAsync(() => (a.mock ? Promise.resolve(null) : a.block()), []);
  const now = useNow(15000);
  // keep it live: a fresh block on the same 15 s tick (useAsync keeps the old one on screen meanwhile)
  const { reload } = b;
  useEffect(() => {
    if (a.mock) return;
    const t = setInterval(reload, 15000);
    return () => clearInterval(t);
  }, [reload, a.mock]);
  if (a.mock)
    return (
      <span class="status sample" title="The contract isn't deployed yet. Nothing here is on chain and nothing can be signed.">
        Sample data
      </span>
    );
  return (
    <span class="status live">
      <span class="dot" aria-hidden="true" />
      {b.data ? (
        <>
          Testnet
          {/* the block details drop out on narrow screens so the menu stays on screen */}
          <span class="status-more">{` · block ${b.data.height.toLocaleString("en-US")} · ${now - b.data.timeMs < 60_000 ? "live" : relative(b.data.timeMs, now)}`}</span>
        </>
      ) : b.state === "loading" ? (
        "Testnet"
      ) : (
        "Testnet node not answering"
      )}
    </span>
  );
}

export function App() {
  const route = useRoute();
  const a = api();
  const mainRef = useRef<HTMLElement>(null);
  const lineRef = useRef<HTMLSpanElement>(null);
  const [menu, setMenu] = useState(false);
  useExternalLinks();
  // the story landing is the web app's; the mini-app opens on the visitor's own record
  const story = route.name === "home" && !MEPASS;

  // On navigation (not first load): focus the new heading, run the yellow line once.
  const first = useRef(true);
  useEffect(() => {
    document.title = TITLES[route.name];
    setMenu(false);
    if (first.current) {
      first.current = false;
      return;
    }
    const h = mainRef.current?.querySelector("h1");
    if (h) {
      h.setAttribute("tabindex", "-1");
      (h as HTMLElement).focus({ preventScroll: true });
    }
    const l = lineRef.current;
    if (l) {
      l.classList.remove("go");
      void l.offsetWidth;
      l.classList.add("go");
    }
  }, [route]);

  useEffect(() => {
    if (!menu) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [menu]);

  const cur = (r: Route) => (r.name === route.name ? "page" : undefined);
  const wallet = useConnectedAddress();
  const endRun = useAsync(() => (story ? a.run() : Promise.resolve([])), [route.name]);
  return (
    <>
      <header class={`nav ${story ? "tone" : ""}`}>
        <div class="wrap">
          <a class="skip" href="#main" onClick={(e) => (e.preventDefault(), mainRef.current?.focus())}>
            Skip to content
          </a>
          <a class="brand" href={href({ name: "home" })} aria-label="Rillo home">
            <Lockup title="Rillo" />
          </a>
          <nav class="navlinks" aria-label="Main">
            {NAV.map(({ r, label }) => (
              <a class="navlink" href={href(r)} aria-current={cur(r)}>
                {label}
              </a>
            ))}
          </nav>
          <Status />
          {!MEPASS && (
            <a class="btn navwallet" href={href({ name: "borrow" })} title={wallet ? `Connected: ${wallet}` : undefined}>
              {wallet ? [<span class="dot" aria-hidden="true" />, <span class="sr-only">Connected wallet </span>, shortAddr(wallet, 7, 4)] : "Connect wallet"}
            </a>
          )}
          <a class="btn primary" href={href({ name: "score" })}>
            Check a score
          </a>
          <button class="menubtn" aria-expanded={menu} aria-controls="sheet" aria-label={menu ? "Close menu" : "Open menu"} onClick={() => setMenu(!menu)}>
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
              {menu ? <path d="M5 5l10 10M15 5L5 15" /> : <path d="M3 6h14M3 14h14" />}
            </svg>
          </button>
        </div>
        <span class="routeline" ref={lineRef} aria-hidden="true" />
      </header>
      {menu && (
        <nav id="sheet" class="sheet" aria-label="Menu" onClick={() => setMenu(false)}>
          {[{ r: { name: "home" } as Route, label: "Home" }, ...NAV].map(({ r, label }) => (
            <a href={href(r)} aria-current={cur(r)}>
              {label}
            </a>
          ))}
          {!MEPASS && <a href={href({ name: "borrow" })}>{wallet ? `Wallet ${shortAddr(wallet, 7, 4)}` : "Connect wallet"}</a>}
          <a class="btn primary" href={href({ name: "score" })}>
            Check a score
          </a>
        </nav>
      )}
      <main id="main" ref={mainRef} tabIndex={-1}>
        {route.name === "home" && (MEPASS ? <MePassHome /> : <Home />)}
        {route.name === "score" && <Score address={route.address} />}
        {route.name === "pool" && <Pool />}
        {route.name === "run" && <Run />}
        {MEPASS && (route.name === "borrow" || route.name === "lend") && <ReadOnly />}
        {!MEPASS && route.name === "borrow" && (
          <Screen title="Borrow" lede="Against your ME ID. 1% per loan.">
            <BorrowBody />
          </Screen>
        )}
        {!MEPASS && route.name === "lend" && (
          <Screen title="Lend" lede="Earn from every loan's fee. No ME ID needed.">
            <LendBody />
          </Screen>
        )}
        {route.name === "start" && (MEPASS ? <MePassStart /> : <Start />)}
        {route.name === "faq" && <Faq />}
      </main>
      <footer class={`closing ${story ? "full after" : ""}`}>
        <div class="wrap">
          {story && (
            <div class="close">
              <div class="close-copy">
              <h2>Check any ME address's Rillo score.</h2>
              <Lookup id="lookup-end" />
              <Tries run={endRun.state === "ok" ? endRun.data : []} />
              <p class="close-run">
                <a class="link go" href={href({ name: "run" })}>
                  Follow one borrower's recorded run on testnet
                </a>
              </p>
              </div>
              <div class="close-visual">
                <Emblem />
              </div>
            </div>
          )}
          <div class="foot">
          <div class="dir">
            <div>
              <a class="brand" href={href({ name: "home" })} aria-label="Rillo home">
                <Lockup title="Rillo" />
              </a>
              <p class="small muted" style={{ marginTop: 12, maxWidth: "26em" }}>
                Credit for verified people and their AI agents, on ME Network.
              </p>
            </div>
            <div>
              <p class="label" id="f-rillo">Rillo</p>
              <ul class="navlist" aria-labelledby="f-rillo">
                {NAV.map(({ r, label }) => (
                  <li>
                    <a href={href(r)}>{label}</a>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <p class="label" id="f-contract">Contract</p>
              {!a.mock && a.contract ? <Addr value={a.contract} /> : <p class="small muted">Not deployed yet</p>}
              <ul style={{ marginTop: 8 }} aria-labelledby="f-contract">
                <li>
                  <a href={REPO} target="_blank" rel="noopener">
                    Source on GitHub
                  </a>
                </li>
                <li>
                  <a href={ME_SITE} target="_blank" rel="noopener">
                    Built on ME Network
                  </a>
                </li>
              </ul>
            </div>
          </div>
          <p class="legal">Unaudited. Testnet only: test MEC has no value.{MEPASS ? " Read-only inside ME Pass." : ""} Rillo never asks for your recovery phrase.</p>
          </div>
        </div>
      </footer>
    </>
  );
}

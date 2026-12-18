// The mini-app's own screens: what ME Pass says about this address, then its
// Rillo record on testnet. Read-only. See app/MINIAPP.md.
import { useEffect, useState } from "preact/hooks";
import { getUser, hostChannel, openExternal, AUTH_WORDS, BridgeError, type MePassUser } from "./bridge";
import { Score } from "../screens/Score";
import { Addr, Notice } from "../components/ui";
import { Emblem } from "../components/motifs";
import { href, useAsync } from "../lib/hooks";
import { api } from "../contract/api";
import { FAUCET } from "../config";

/** True in the mini-app build (npm run build:mepass). */
export const MEPASS = import.meta.env.VITE_RILLO_TARGET === "mepass";

type State = { phase: "checking" } | { phase: "outside" } | { phase: "ok"; user: MePassUser } | { phase: "error"; error: BridgeError };

// one read per page load, shared by every screen (article_4 §12.1: no repeated getUserInfo)
let shared: Promise<MePassUser> | null = null;
const listeners = new Set<(s: State) => void>();
let current: State = { phase: "checking" };

function set(s: State) {
  current = s;
  listeners.forEach((f) => f(s));
}

export function readUser(again = false) {
  if (!hostChannel()) return set({ phase: "outside" });
  if (shared && !again) return;
  set({ phase: "checking" });
  shared = getUser();
  shared.then(
    (user) => set({ phase: "ok", user }),
    (e) => {
      shared = null;
      set({ phase: "error", error: e instanceof BridgeError ? e : new BridgeError("bad-answer", "ME Pass's answer couldn't be read") });
    },
  );
}

export function useMePass(): State {
  const [s, setS] = useState<State>(current);
  useEffect(() => {
    listeners.add(setS);
    readUser();
    setS(current);
    return () => void listeners.delete(setS);
  }, []);
  return s;
}

/** Inside ME Pass, links that leave Rillo open in the phone's browser through openLink. */
export function useExternalLinks() {
  useEffect(() => {
    if (!MEPASS) return;
    const click = (e: MouseEvent) => {
      const a = (e.target as Element).closest?.("a");
      if (!a || a.target !== "_blank" || !hostChannel()) return;
      e.preventDefault();
      openExternal(a.href);
    };
    document.addEventListener("click", click, true);
    return () => document.removeEventListener("click", click, true);
  }, []);
}

const WHY: Record<BridgeError["kind"], string> = {
  "not-host": "This page isn't running inside ME Pass.",
  timeout: "ME Pass didn't answer in time.",
  "host-error": "ME Pass declined to share the address.",
  "bad-answer": "ME Pass's answer had no ME address in it.",
};

/** The mini-app's home: the ME Pass address, then its testnet record. */
export function MePassHome() {
  const s = useMePass();
  return (
    <>
      <section class="page mepass" aria-labelledby="h-mepass">
        <div class="wrap">
          <div class="mepass-head">
            <div>
              <h1 id="h-mepass">Your Rillo record</h1>
              <p class="lead" style={{ marginTop: 12 }}>
                Rillo reads it from ME testnet, using the address ME Pass shows. Nothing to sign.
              </p>
            </div>
            <div class="mepass-emblem" aria-hidden="true">
              <Emblem />
            </div>
          </div>
          <div style={{ marginTop: 28 }}>
            {s.phase === "checking" && <p class="muted">Asking ME Pass for your address…</p>}
            {s.phase === "outside" && (
              <Notice title="Open Rillo inside ME Pass to see your own record.">
                <p>
                  Here you can still <a href={href({ name: "score" })}>check any address</a>, see <a href={href({ name: "pool" })}>the pool</a> and
                  follow <a href={href({ name: "run" })}>the recorded run</a>.
                </p>
              </Notice>
            )}
            {s.phase === "error" && (
              <Notice tone="warn" title={WHY[s.error.kind]}>
                <p>
                  <button class="btn" onClick={() => readUser(true)}>
                    Ask again
                  </button>{" "}
                  or <a href={href({ name: "score" })}>check an address by hand</a>.
                </p>
              </Notice>
            )}
            {s.phase === "ok" && <Identity user={s.user} />}
          </div>
        </div>
      </section>
      {s.phase === "ok" && <Score address={s.user.address} own />}
    </>
  );
}

function Identity({ user }: { user: MePassUser }) {
  return (
    <>
      <dl class="mepass-id">
      <div>
        <dt class="label">ME Pass address</dt>
        <dd>
          <Addr value={user.address} />
        </dd>
      </div>
      <div>
        <dt class="label">ME Pass verification</dt>
        <dd>{AUTH_WORDS[user.authStatus]}</dd>
      </div>
      </dl>
      <TestnetNote address={user.address} />
    </>
  );
}

/**
 * ME Pass's verification is its own (mainnet) check; Rillo's demo reads testnet, which keeps its own ME IDs.
 * Say which case this address is in, so an address that already has a testnet ME ID isn't told it needs one.
 */
function TestnetNote({ address }: { address: string }) {
  const id = useAsync(() => api().meId(address), [address]);
  const has = id.state === "ok" && id.data;
  return (
    <p class="small muted" style={{ marginTop: 16 }}>
      That's ME Pass's own check. Rillo's demo runs on ME testnet, which keeps its own ME IDs
      {id.state !== "ok"
        ? "."
        : has
          ? `: this address holds testnet ME ID ${id.data!.did}, and its Rillo record is below.`
          : ": this address has none yet, so it needs a testnet ME ID to get a score there."}
    </p>
  );
}

/** The no-ME-ID path inside ME Pass: the address is already known, so it's two steps in a browser. */
export function MePassStart() {
  const s = useMePass();
  return (
    <div class="page">
      <div class="wrap">
        <h1>Get a testnet ME ID for this address</h1>
        <p class="lead" style={{ marginTop: 12 }}>
          ME's faucet page needs a desktop or phone browser: an email code and a captcha. It's a test ID, with no real identity check.
        </p>
        <ol class="steps measure" style={{ marginTop: 40 }}>
          <li>
            <span>
              <b>Copy your address</b>
              {s.phase === "ok" ? <Addr value={s.user.address} link={false} /> : "Open this inside ME Pass to see it here."}
            </span>
          </li>
          <li>
            <span>
              <b>Apply on ME's faucet page</b>
              <a href={FAUCET} target="_blank" rel="noopener">
                Open the faucet page
              </a>
              , then the Testnet ME ID tab: paste the address and apply for Advanced. The Faucet tab sends 2 test MEC a day to the same address.
            </span>
          </li>
          <li>
            <span>
              <b>Come back here</b>
              Your score shows once the ME ID is on chain.
            </span>
          </li>
        </ol>
      </div>
    </div>
  );
}

/** Borrow and Lend inside ME Pass: read-only until signing is proven on testnet. */
export function ReadOnly() {
  return (
    <div class="page">
      <div class="wrap">
        <h1>Read-only inside ME Pass</h1>
        <p class="lead measure" style={{ marginTop: 12 }}>
          Borrowing and lending need a signature on ME testnet, and ME hasn't confirmed that ME Pass signs there. Until it does, use the web app
          with ME's wallet for those.
        </p>
        <p style={{ marginTop: 24 }}>
          <a class="link go" href={href({ name: "home" })}>
            Back to your record
          </a>
        </p>
      </div>
    </div>
  );
}

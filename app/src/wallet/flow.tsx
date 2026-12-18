// The wallet connection and the one flow every action goes through:
// check with the chain (simulate) -> say what will happen -> sign -> confirm on chain.

import { useEffect, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { api } from "../contract/api";
import { connectKeplr, connectMeWallet, hasKeplr, hasMeWallet, WalletError, type Signer, type WalletKind } from "./wallets";
import type { Coin, Simulation } from "./tx";
// Transaction encoding (cosmjs-types) is the largest part of the wallet code.
// It loads when someone checks an action, or once the page is idle, so the
// Borrow and Lend screens paint without waiting for it.
const txModule = () => import("./tx");
if (typeof window !== "undefined") {
  const idle = (window as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1500));
  idle(() => void txModule());
}
import { ChainError, contractReason, type TxEvent } from "../lib/lcd";
import { FAUCET, WALLET_STORE } from "../config";
import { mecNumber } from "../lib/format";
import { href } from "../lib/hooks";
import { Notice, TxLink, Addr } from "../components/ui";
import { MOCK } from "../contract/mock";

// ---------- connection ----------

export interface WalletState {
  signer: Signer | null;
  /** In mock mode the screens show a sample account and nothing can be signed. */
  sampleAddress: string | null;
  /** Read-only: an address being looked at with no wallet. Actions are simulated as it, never signed. */
  watching: string | null;
  watch(address: string | null): void;
  connecting: WalletKind | null;
  error: string;
  connect(kind: WalletKind): void;
  disconnect(): void;
}

let remembered: Signer | null = null;
const listeners = new Set<() => void>();
/** One wallet for the whole visit: Borrow, Lend and the header's wallet button all follow it. */
function remember(s: Signer | null) {
  remembered = s;
  listeners.forEach((f) => f());
}

/** The connected wallet's address, or null; the header shows it. */
export function useConnectedAddress(): string | null {
  const [addr, setAddr] = useState<string | null>(remembered?.address ?? null);
  useEffect(() => {
    const f = () => setAddr(remembered?.address ?? null);
    listeners.add(f);
    f();
    return () => void listeners.delete(f);
  }, []);
  return addr;
}

export function useWallet(sample: "borrower" | "lender" | "agent" = "borrower"): WalletState {
  const mock = api().mock;
  const [signer, setSigner] = useState<Signer | null>(remembered);
  const [connecting, setConnecting] = useState<WalletKind | null>(null);
  const [error, setError] = useState("");
  const [watching, setWatching] = useState<string | null>(null);
  useEffect(() => {
    if (!signer?.onAccountChange) return;
    return signer.onAccountChange(() => {
      remember(null);
      setSigner(null);
      setError("The wallet switched accounts. Connect again to continue.");
    });
  }, [signer]);
  return {
    signer,
    sampleAddress: mock ? MOCK[sample] : null,
    watching: signer ? null : watching,
    watch: setWatching,
    connecting,
    error,
    connect(kind) {
      setError("");
      setConnecting(kind);
      (kind === "mewallet" ? connectMeWallet() : connectKeplr()).then(
        (s) => {
          remember(s);
          setSigner(s);
          setConnecting(null);
        },
        (e: Error) => {
          setError(e.message);
          setConnecting(null);
        },
      );
    },
    disconnect() {
      remember(null);
      setSigner(null);
    },
  };
}

/**
 * Which wallets the page can see. Extensions inject `window.meWallet` / `window.keplr`
 * after the page starts, often after the first render (seen with Meta Earth Wallet
 * 3.5.10), so look again on load and every 250 ms for 5 s, not only once.
 */
export function useWalletPresence(): { me: boolean; kp: boolean } {
  const [seen, setSeen] = useState(() => ({ me: hasMeWallet(), kp: hasKeplr() }));
  useEffect(() => {
    const look = () => setSeen((s) => (s.me === hasMeWallet() && s.kp === hasKeplr() ? s : { me: hasMeWallet(), kp: hasKeplr() }));
    const t = setInterval(look, 250);
    const stop = setTimeout(() => clearInterval(t), 5000);
    window.addEventListener("load", look);
    look();
    return () => {
      clearInterval(t);
      clearTimeout(stop);
      window.removeEventListener("load", look);
    };
  }, []);
  return seen;
}

export function Connect({ w, needsMeId, lookFirst }: { w: WalletState; needsMeId: boolean; lookFirst?: { address: string; who: string } }) {
  const { me, kp } = useWalletPresence();
  return (
    <div>
      {lookFirst && (
        <div class="lookfirst" style={{ marginBottom: 32 }}>
          <p>
            <b>No wallet? Look first.</b> Open the account of {lookFirst.who}, read-only. The chain checks each action as if they sent it;
            nothing is signed or sent.
          </p>
          <div class="btnrow" style={{ marginTop: 12 }}>
            <button class="btn" onClick={() => w.watch(lookFirst.address)}>
              Look without a wallet
            </button>
          </div>
        </div>
      )}
      <p>{needsMeId ? "To borrow, you need a wallet with test MEC and an advanced testnet ME ID." : "To lend, you need a wallet with test MEC."}</p>
      <div class="action" style={{ marginTop: 0 }}>
      <div class="btnrow">
        <button class="btn primary" onClick={() => w.connect("mewallet")} disabled={!me || !!w.connecting} aria-describedby="mw-note">
          {w.connecting === "mewallet" ? "Waiting for the wallet…" : "Connect Meta Earth Wallet"}
        </button>
        <button class="btn" onClick={() => w.connect("keplr")} disabled={!kp || !!w.connecting}>
          {w.connecting === "keplr" ? "Waiting for Keplr…" : "Use Keplr instead"}
        </button>
      </div>
      </div>
      <p id="mw-note" class="small muted" style={{ marginTop: 8 }}>
        {me ? (
          <>Switch the wallet to Meta Earth Testnet first (click its avatar, then Switch Network). It doesn't tell pages which network it's on.</>
        ) : (
          <>
            {kp ? "Meta Earth Wallet isn't in this browser." : "Neither Meta Earth Wallet nor Keplr is in this browser."}{" "}
            <a href={WALLET_STORE} target="_blank" rel="noopener">
              {kp ? "Get it from the Chrome Web Store" : "Get Meta Earth Wallet from the Chrome Web Store"}
            </a>
            .
          </>
        )}
      </p>
      {needsMeId && (
        <p class="small" style={{ marginTop: 8 }}>
          No ME ID yet? <a href={href({ name: "start" })}>Get a free testnet one</a>
        </p>
      )}
      {w.error && (
        <div style={{ marginTop: 12 }}>
          <Notice tone="bad" title="Couldn't connect." live>
            <p>{w.error}</p>
          </Notice>
        </div>
      )}
    </div>
  );
}

export function WhoBar({ w, extra }: { w: WalletState; extra?: ComponentChildren }) {
  const addr = w.signer?.address ?? w.sampleAddress ?? w.watching;
  if (!addr) return null;
  return (
    <p class="small who">
      <span>
        {w.signer ? w.signer.name : w.watching ? "Read-only, no wallet" : "Sample account"} · <Addr value={addr} />
      </span>
      {extra}
      {w.watching && (
        <button class="linkbtn small" onClick={() => w.watch(null)}>
          Connect a wallet instead
        </button>
      )}
      {w.signer && (
        <button class="linkbtn small" onClick={w.disconnect}>
          Disconnect
        </button>
      )}
    </p>
  );
}

// ---------- contract refusals, with what to do about them ----------

const umec = (s: string) => `${mecNumber(s)} MEC`;
const FIXES: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/this address has no ME ID/, () => "Rillo lends only to verified people. Get a free testnet ME ID from ME's faucet page, then try again."],
  [/ME's ID lookup failed/, () => "ME didn't confirm this ME ID just now, so nothing was sent. Try again in a moment."],
  [/ME ID is not active/, () => "This ME ID has been deactivated by ME. Credit can't be used until ME reactivates it."],
  [/verification level (\d+) is below the required level (\d+)/, (m) => `Apply for Advanced Verification (level ${m[2]}) on ME's faucet page, in the Testnet ME ID tab.`],
  [/borrowing is paused/, () => "The admin has paused new loans. Repaying and withdrawing still work."],
  [/credit is frozen/, () => "Repay the defaulted loan in full. That unfreezes this ME ID at tier 0."],
  [/loan (\d+) of this ME ID is past due and grace/, (m) => `Loan #${m[1]} is past its grace period. Repay it first; until then this ME ID can't borrow more.`],
  [/requested (\d+) exceeds available credit (\d+)/, (m) => `You asked for ${umec(m[1])} including the fee, but ${umec(m[2])} is available. Borrow less, or repay an open loan first.`],
  [/too many active loans.*max (\d+)/, (m) => `Each ME ID can have ${m[1]} loans open at once. Repay one first.`],
  [/pool has (\d+) idle liquidity, (\d+) requested/, (m) => `The pool has ${umec(m[1])} free to lend right now. Borrow that much or less, or try again after repayments come in.`],
  [/first-loss layer is below the minimum ratio; new loans are paused/, () => "New loans are paused until the first-loss layer is refilled. Try again later."],
  [/withdrawal would leave the first-loss layer below the minimum ratio/, () => "While loans are out, first-loss can't drop below its minimum share. Withdraw less, or wait for loans to be repaid."],
  [/not enough shares/, () => "You're asking for more than your position is worth. Use the full amount shown, or less."],
  [/loan is not active/, () => "That loan is already settled."],
  [/agent line not found/, () => "This address has no credit line. Ask the person who vouches for it to open one."],
  [/agent line is revoked or expired/, () => "The line was closed or has expired. The owner can open a new one."],
  [/already has an agent line/, () => "That agent already serves someone. An agent can have one owner at a time."],
  [/too many agent lines.*max (\d+)/, (m) => `You can have ${m[1]} open agent lines. Close one first.`],
  [/an agent cannot be its owner/, () => "Use a different address for the agent."],
  [/vault balance is empty/, () => "The vault has less than that. Withdraw the balance shown, or less."],
  [/fixed deposit does not belong to the sender/, () => "Choose one of your own fixed deposits."],
  [/fixed deposit is expired or too small/, () => "The deposit must stay locked at least one more loan term, and be at least the minimum shown."],
  [/deposit is locked for one loan term after the last deposit, until (\d+)/, (m) => `A deposit stays in for one loan term. You can withdraw from ${new Date(Number(m[1]) * 1000).toUTCString()}.`],
  [/this layer has unrecovered losses/, () => "This layer took a loss that hasn't been repaid yet, so it takes no new money until it is. The other layer may be open."],
  [/of the same ME ID is past its grace period: it gets the vault first/, () => "An older loan of this ME ID is past its grace period. The vault pays that one first."],
  [/would take the first-loss layer below its minimum ratio/, () => "The senior layer is full for now: first-loss has to grow before it takes more. Deposit less, or into first-loss."],
  [/commitment already counts|commitment bonus already used/, () => "A commitment already counts for this ME ID. Once its deposit unlocks, a new one renews it."],
  [/Insufficient funds|insufficient funds/i, () => "There isn't enough MEC in this address. Get test MEC from ME's faucet page."],
];
export function explain(reason: string): string | undefined {
  for (const [re, f] of FIXES) {
    const m = reason.match(re);
    if (m) return f(m);
  }
  return undefined;
}

function Refusal({ reason, raw }: { reason?: string; raw: string }) {
  const r = reason ?? raw;
  const fix = explain(r);
  return (
    <Notice tone="bad" title="The contract would refuse this." live>
      {fix ? (
        <>
          <p>{fix}</p>
          <p class="small muted">
            The contract's words: <q>{r.replace(/\.+$/, "")}</q>.
          </p>
        </>
      ) : (
        <p>
          It says: <q>{r.replace(/\.+$/, "")}</q>.
        </p>
      )}
      {/faucet/.test(fix ?? "") && (
        <p>
          <a href={FAUCET} target="_blank" rel="noopener">
            Open ME's faucet page
          </a>
        </p>
      )}
    </Notice>
  );
}

// ---------- one action ----------

export interface Built {
  msg: unknown;
  funds: Coin[];
  memo: string;
}
export type Builder = () => Built | { invalid: string };

type Phase =
  | { k: "idle" }
  | { k: "checking" }
  | { k: "ready"; sim: Simulation; built: Built }
  | { k: "refused"; reason?: string; raw: string }
  /** The form's own check, before anything is asked of the chain. */
  | { k: "invalid"; message: string }
  | { k: "signing"; sim: Simulation; built: Built }
  | { k: "waiting"; hash: string }
  | { k: "done"; hash: string; events: TxEvent[] }
  | { k: "failed"; message: string; hash?: string };

export function Action(props: {
  w: WalletState;
  contract: string;
  build: Builder;
  /** What will happen, from the simulated contract response. */
  describe: (events: TxEvent[], built: Built) => ComponentChildren;
  /** What did happen, from the real transaction. */
  result?: (events: TxEvent[]) => ComponentChildren;
  check: string;
  confirm: string;
  risk?: string;
  onDone?: () => void;
  /** Hide the check button once done (the action can't be repeated, e.g. the loan is settled). */
  finalOnceDone?: boolean;
  /** Mock mode: a preview built from the sample data instead of a simulation. */
  mockPreview?: (built: Built) => ComponentChildren;
}) {
  const [ph, setPh] = useState<Phase>({ k: "idle" });
  const { w } = props;
  const sender = w.signer?.address ?? w.watching ?? undefined;

  const check = async () => {
    const b = props.build();
    if ("invalid" in b) {
      setPh({ k: "invalid", message: b.invalid });
      return;
    }
    if (!sender) {
      setPh({ k: "ready", sim: { gasUsed: 0, gasLimit: 0, feeUmec: 0n, events: [] }, built: b });
      return;
    }
    setPh({ k: "checking" });
    try {
      const tx = await txModule();
      try {
        const sim = await tx.simulateExecute(sender, props.contract, b.msg, b.funds);
        setPh({ k: "ready", sim, built: b });
      } catch (e) {
        if (e instanceof tx.NoAccountError) setPh({ k: "refused", raw: e.message, reason: "insufficient funds" });
        else throw e;
      }
    } catch (e) {
      // a ChainError with no HTTP status never reached the node (offline, timeout): not a refusal
      if (e instanceof ChainError && e.status !== undefined) setPh({ k: "refused", reason: e.reason, raw: e.message });
      else setPh({ k: "failed", message: (e as Error).message });
    }
  };

  const sign = async () => {
    if (ph.k !== "ready" || !w.signer) return;
    const { sim, built } = ph;
    setPh({ k: "signing", sim, built });
    let hash: string;
    try {
      hash = await w.signer.execute(props.contract, built.msg, built.funds, built.memo, sim.gasLimit);
    } catch (e) {
      const m = e instanceof WalletError ? e.message : e instanceof ChainError ? (contractReason(e.message) ?? e.message) : (e as Error).message;
      setPh({ k: "failed", message: m });
      return;
    }
    setPh({ k: "waiting", hash });
    const t = await (await txModule()).waitForTx(hash, 60_000);
    if (!t) {
      setPh({
        k: "failed",
        hash,
        message:
          w.signer.kind === "mewallet"
            ? "The wallet sent it, but it hasn't appeared on testnet after a minute. If the wallet is set to Mainnet, the transaction went there instead; switch it to Testnet. Otherwise check the link and reload in a moment."
            : "It was sent, but hasn't appeared in a block after a minute. Check the link and reload in a moment.",
      });
      return;
    }
    if (t.code !== 0) {
      setPh({ k: "failed", hash, message: contractReason(t.raw_log) ?? t.raw_log });
      return;
    }
    setPh({ k: "done", hash, events: t.events });
    props.onDone?.();
  };

  const busy = ph.k === "checking" || ph.k === "signing" || ph.k === "waiting";
  const mock = api().mock;
  return (
    <div class="action">
      {props.risk && <p class="small muted" style={{ marginTop: 12 }}>{props.risk}</p>}
      {(ph.k === "idle" || ph.k === "refused" || ph.k === "invalid" || ph.k === "failed" || (ph.k === "done" && !props.finalOnceDone)) && (
        <div class="btnrow">
          <button class="btn primary" onClick={check} disabled={busy}>
            {props.check}
          </button>
        </div>
      )}
      <div aria-live="polite" style={{ marginTop: 12 }}>
        {ph.k === "checking" && <p class="muted">Checking with the chain…</p>}
        {ph.k === "refused" && <Refusal reason={ph.reason} raw={ph.raw} />}
        {ph.k === "invalid" && (
          <p class="small warn" role="alert">
            {ph.message}
          </p>
        )}
        {(ph.k === "ready" || ph.k === "signing") && (
          <Notice title={mock ? "What would happen (sample, not checked on chain)" : "What will happen, checked with the chain"}>
            {mock && props.mockPreview ? props.mockPreview(ph.built) : props.describe(ph.sim.events, ph.built)}
            {!mock && (
              <p class="small muted" style={{ marginTop: 6 }}>
                Network fee about {mecNumber(ph.sim.feeUmec, 8)} MEC.{" "}
                {w.signer ? "Nothing moves until you confirm in your wallet." : "Read-only: this was a simulation, and nothing was sent."}
              </p>
            )}
          </Notice>
        )}
        {ph.k === "ready" && (
          <div class="btnrow" style={{ alignItems: "center" }}>
            {!mock && w.watching ? (
              <button class="btn" onClick={() => w.watch(null)}>
                Connect a wallet to do this yourself
              </button>
            ) : (
              <button class="btn primary" onClick={sign} disabled={mock || !w.signer} aria-describedby={mock ? "mock-sign" : undefined}>
                {props.confirm}
              </button>
            )}
            <button class="linkbtn" onClick={() => setPh({ k: "idle" })}>
              Change the amount
            </button>
          </div>
        )}
        {ph.k === "ready" && mock && (
          <p id="mock-sign" class="small muted">
            Signing turns on when the contract is live.
          </p>
        )}
        {ph.k === "signing" && <p class="muted">Confirm it in your wallet…</p>}
        {ph.k === "waiting" && (
          <p class="muted">
            Sent. Waiting for the next block (about 5 seconds)… <TxLink hash={ph.hash} />
          </p>
        )}
        {ph.k === "done" && (
          <Notice tone="good" title="Done, on chain." live>
            {props.result ? props.result(ph.events) : null}
            <p>
              <TxLink hash={ph.hash}>See the transaction on ME's explorer</TxLink>
            </p>
          </Notice>
        )}
        {ph.k === "failed" && (
          <Notice tone="bad" title="It didn't go through." live>
            <p>{ph.message}</p>
            {explain(ph.message) && <p>{explain(ph.message)}</p>}
            {ph.hash && (
              <p>
                <TxLink hash={ph.hash}>Look it up on ME's explorer</TxLink>
              </p>
            )}
          </Notice>
        )}
      </div>
    </div>
  );
}

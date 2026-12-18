import { useState } from "preact/hooks";
import { api } from "../contract/api";
import type { AgentLine, Config, CreditResponse, LineOffer, Loan } from "../contract/types";
import { useWallet, Connect, WhoBar, Action, type Built, type WalletState } from "../wallet/flow";
import { useAsync, href } from "../lib/hooks";
import { mecNumber, parseMec, when, relative, duration, isMeAddress, tsToMs } from "../lib/format";
import { wasmAttr, type TxEvent } from "../lib/lcd";
import { DENOM, LCD, RUN_BORROWER } from "../config";
import { Notice, Loading, ReadError, Addr } from "../components/ui";
import { LoanReminder } from "../components/Reminder";
import { PROMOTION_WORDS, effectiveTier, scoreAfterQualifying, TIER_MIN_SCORE } from "../contract/promotion";
import type { MeId } from "../lib/lcd";

interface Account {
  me: MeId | null;
  cfg: Config;
  credit?: CreditResponse;
  loans: Loan[];
  vault: string;
  lines: AgentLine[];
  offers: LineOffer[];
  balance: bigint;
  /** The pool's money free to lend now (pool.idle); a loan above it is refused. */
  idle: bigint | null;
}

async function loadAccount(address: string): Promise<Account> {
  const a = api();
  // credit_by_address resolves the ME ID itself, so it joins the first round
  const [me, cfg, balance, credit] = await Promise.all([a.meId(address), a.config(), a.balance(address), a.creditByAddress(address).catch(() => undefined)]);
  if (!me) return { me, cfg, loans: [], vault: "0", lines: [], offers: [], balance, idle: null };
  const [loans, vault, lines, offers, idle] = await Promise.all([
    a.loansByDid(me.did),
    a.vault(me.did).catch(() => "0"),
    a.agentLinesByDid(me.did).catch(() => []),
    a.agentOffersByDid(me.did).catch(() => []),
    a.pool().then((p) => BigInt(p.pool.idle)).catch(() => null),
  ]);
  return { me, cfg, credit, loans, vault, lines, offers, balance, idle };
}

const TABS = ["Borrow", "Repay", "More"] as const;
type Tab = (typeof TABS)[number];

export default function Borrow() {
  const w = useWallet("borrower");
  const address = w.signer?.address ?? w.sampleAddress ?? w.watching;
  const lookFirst = RUN_BORROWER ? { address: RUN_BORROWER, who: "the borrower from the recorded run" } : undefined;
  // the heading is drawn by app.tsx so it paints before this chunk loads
  return <section>{address ? <Signed w={w} address={address} /> : <Connect w={w} needsMeId lookFirst={lookFirst} />}</section>;
}

function Signed({ w, address }: { w: WalletState; address: string }) {
  const acc = useAsync(() => loadAccount(address), [address]);
  const [picked, setTab] = useState<Tab | null>(null);
  // after an action, reload keeps the panels (and the action's result) on screen
  if (acc.state === "error") return <ReadError error={acc.error} retry={acc.reload} what="your account" />;
  if (!acc.data) return <Loading what="your account" />;
  const d = acc.data;
  const reload = acc.reload;
  const active = d.loans.filter((l) => l.status === "active").sort((x, y) => tsToMs(x.due_at) - tsToMs(y.due_at));
  // with money owed, repaying is the first thing to offer
  const tab: Tab = picked ?? (active.length ? "Repay" : "Borrow");
  const onTabKey = (e: KeyboardEvent) => {
    const i = TABS.indexOf(tab);
    const next = e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i + TABS.length - 1) % TABS.length : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    setTab(TABS[next]);
    document.getElementById(`tab-${TABS[next]}`)?.focus();
  };

  return (
    <>
      <WhoBar w={w} extra={<span class="muted">{mecNumber(d.balance)} MEC in this address</span>} />
      {d.me && (
        <LoanReminder
          loans={d.loans}
          cfg={d.cfg}
          now={Date.now()}
          action={
            tab !== "Repay" && (
              <p>
                <button class="btn" onClick={() => setTab("Repay")}>
                  Repay now
                </button>
              </p>
            )
          }
        />
      )}
      {!d.me ? (
        <Notice tone="warn" title="No ME ID on this address.">
          <p>
            <a href={href({ name: "start" })}>Get a free testnet ME ID</a>, then come back. Lending needs none: <a href={href({ name: "lend" })}>Lend</a>
          </p>
        </Notice>
      ) : d.me.level < d.cfg.min_kyc_level ? (
        <Notice tone="warn" title="This ME ID can't borrow yet.">
          <p>
            Level {d.me.level}; borrowing needs {d.cfg.min_kyc_level}, Advanced. <a href={href({ name: "start" })}>Apply on ME's faucet page</a>
          </p>
        </Notice>
      ) : !d.me.active ? (
        <Notice tone="bad" title="This ME ID isn't active.">
          <p>ME has deactivated it, so it can't borrow. Repaying still works.</p>
        </Notice>
      ) : null}

      {d.me && d.credit && (
        <>
          <div class="figs flush" style={{ "--n": 3, marginTop: 8 } as never}>
            <div>
              <span class="label">
                Limit, tier {effectiveTier(d.credit.record.tier, d.credit.score.score)}
                {effectiveTier(d.credit.record.tier, d.credit.score.score) < d.credit.record.tier ? " (held by the score)" : ""}
              </span>
              <b>
                {mecNumber(d.credit.limit)} <span class="unit">MEC</span>
              </b>
            </div>
            <div>
              <span class="label">You can borrow</span>
              <b class={d.credit.frozen ? "bad" : ""}>
                {d.credit.frozen
                  ? "Frozen"
                  : [mecNumber(d.idle !== null && d.idle < BigInt(d.credit.available) ? d.idle : BigInt(d.credit.available)), " ", <span class="unit">MEC</span>]}
              </b>
              {!d.credit.frozen && d.idle !== null && d.idle < BigInt(d.credit.available) && (
                <span class="small muted">the pool has only this much free now</span>
              )}
            </div>
            <div>
              <span class="label">Owed</span>
              <b class={active.length && tsToMs(active[0].due_at) < Date.now() ? "bad" : ""}>{mecNumber(d.credit.record.outstanding)} <span class="unit">MEC</span></b>
              {active.length > 0 && (
                <span class="small muted">
                  {tsToMs(active[0].due_at) < Date.now() ? "was due" : "due"} {relative(tsToMs(active[0].due_at))}
                </span>
              )}
            </div>
          </div>

          <div role="tablist" class="tabs" aria-label="What to do" style={{ marginTop: 40 }} onKeyDown={onTabKey}>
            {TABS.map((t) => (
              <button role="tab" aria-selected={t === tab} tabIndex={t === tab ? 0 : -1} aria-controls={`panel-${t}`} id={`tab-${t}`} onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} style={{ paddingTop: 24, maxWidth: 640 }}>
            {tab === "Borrow" && <BorrowPanel w={w} d={d} onDone={reload} />}
            {tab === "Repay" && <RepayPanel w={w} d={d} onDone={reload} />}
            {tab === "More" && (
              <>
                <h3>Repayment vault</h3>
                <VaultPanel w={w} d={d} onDone={reload} />
                <h3 style={{ marginTop: 48 }}>Agent lines</h3>
                <AgentsPanel w={w} d={d} onDone={reload} />
                <h3 style={{ marginTop: 48 }}>Commitment bonus</h3>
                <CommitPanel w={w} d={d} address={address} onDone={reload} />
              </>
            )}
          </div>
        </>
      )}
    </>
  );
}

// ---------- shared ----------

function AmountField({ id, label, value, set, hint, max }: { id: string; label: string; value: string; set: (s: string) => void; hint?: string; max?: bigint }) {
  return (
    <div>
      <label class="label" for={id}>
        {label}
      </label>
      <div class="field" style={{ marginTop: 6 }}>
        <input id={id} inputMode="decimal" type="text" autocomplete="off" value={value} onInput={(e) => set((e.target as HTMLInputElement).value)} aria-describedby={`${id}-hint`} />
        <span style={{ alignSelf: "center" }}>MEC</span>
        {max !== undefined && max > 0n && (
          <button class="linkbtn" type="button" onClick={() => set(mecNumber(max, 8).replace(/,/g, ""))}>
            Max
          </button>
        )}
      </div>
      {hint && (
        <p id={`${id}-hint`} class="small muted" style={{ marginTop: 6 }}>
          {hint}
        </p>
      )}
    </div>
  );
}

const memo = (what: string) => `rillo app: ${what}`;
const P = ({ children }: { children: preact.ComponentChildren }) => <p style={{ marginTop: 4 }}>{children}</p>;
// the contract rounds the fee up, at least 1 unit per loan (SECURITY.md A12)
// the scheduled keeper's interval (.github/workflows/agents.yml cron: every 15 minutes)
const KEEPER_EVERY_SECS = 900;
const fee = (cfg: Config, principal: bigint) => (principal * BigInt(cfg.fee_bps) + 9_999n) / 10_000n;

// ---------- borrow ----------

function BorrowPanel({ w, d, onDone }: { w: WalletState; d: Account; onDone: () => void }) {
  const cfg = d.cfg;
  const avail = BigInt(d.credit!.available);
  // the limit covers principal + fee; the pool can only lend what it holds idle
  const byCredit = (avail * 10_000n) / (10_000n + BigInt(cfg.fee_bps));
  const poolBound = d.idle !== null && d.idle < byCredit;
  const maxPrincipal = poolBound ? d.idle! : byCredit;
  // looking without a wallet: start at half the most, rounded up to 0.01 MEC, so one tap shows the chain's answer
  const [v, setV] = useState(() => {
    if (w.signer || maxPrincipal <= 0n) return "";
    const half = ((maxPrincipal / 2n + 999_999n) / 1_000_000n) * 1_000_000n;
    return mecNumber(half > maxPrincipal ? maxPrincipal : half, 8).replace(/,/g, "");
  });
  const build = (): Built | { invalid: string } => {
    const u = parseMec(v);
    if (u === null || u <= 0n) return { invalid: "Enter an amount, like 0.1." };
    return { msg: { borrow: { amount: u.toString() } }, funds: [], memo: memo("borrow") };
  };
  const words = (principal: bigint, f: bigint, dueMs: number) => {
    const top = d.credit!.record.tier >= cfg.limit_ladder.length - 1;
    const minQualify = (BigInt(d.credit!.limit) * BigInt(cfg.min_utilization_bps)) / 10_000n;
    const big = principal * 10_000n >= BigInt(d.credit!.limit) * BigInt(cfg.min_utilization_bps);
    // 0.4.4: a step up the score can't use is refused (promotion: score), so say so instead
    const tierNow = d.credit!.record.tier;
    const scoreBlocks = !top && effectiveTier(tierNow + 1, scoreAfterQualifying(d.credit!.score)) <= tierNow;
    const needScore = TIER_MIN_SCORE[Math.min(tierNow + 1, TIER_MIN_SCORE.length - 1)];
    const counts = !top && big && !scoreBlocks;
    return (
      <>
        <ul class="rows receipt">
          <li>
            <span class="k">You get now</span>
            <span class="v">{mecNumber(principal, 8)} MEC</span>
          </li>
          <li>
            <span class="k">You owe</span>
            <span class="v">
              {mecNumber(principal + f, 8)} MEC
              <small>
                by {when(dueMs)}, {relative(dueMs)} · fee {mecNumber(f, 8)}
              </small>
            </span>
          </li>
          <li>
            <span class="k">Your tier</span>
            <span class="v">
              <span class={`chip ${counts ? "on" : ""}`}>{top ? "Top tier" : counts ? "Counts toward moving up" : "Won't move you up"}</span>
              <small>
                {top
                  ? "On-time repayment still raises the score"
                  : counts
                    ? `Keep it ${duration(cfg.min_promotion_age_secs)}, repay on time`
                    : scoreBlocks
                      ? `The next tier needs a score of ${needScore} (${d.credit!.score.score} now); on time${big ? "" : ` and ${mecNumber(minQualify)} MEC or more`}, it adds 25`
                      : `Needs ${mecNumber(minQualify)} MEC or more`}
              </small>
            </span>
          </li>
        </ul>
        <p class="small" style={{ marginTop: 12 }}>
          Late within {duration(cfg.grace_secs)} of the due time costs a tier. After that it's a default: anyone can mark it, which freezes this ME
          ID until it's repaid, and repaying it then books the default too.
        </p>
      </>
    );
  };
  return (
    <>
      <AmountField
        id="borrow-amt"
        label="How much"
        value={v}
        set={setV}
        max={maxPrincipal}
        hint={
          poolBound
            ? `Up to ${mecNumber(maxPrincipal)} MEC: that is all the pool has free to lend right now (your credit would allow ${mecNumber(byCredit)} MEC).`
            : `Up to ${mecNumber(maxPrincipal)} MEC: your available ${mecNumber(avail)} MEC covers the loan and its ${cfg.fee_bps / 100}% fee.`
        }
      />
      <Action
        w={w}
        contract={api().contract}
        build={build}
        check="Check this loan"
        confirm="Borrow in wallet"
        risk="Only borrow what you can repay by the due time. Rillo is unaudited."
        onDone={onDone}
        describe={(ev) => {
          const p = BigInt(wasmAttr(ev, "principal") ?? "0");
          const f = BigInt(wasmAttr(ev, "fee") ?? "0");
          const due = Number(wasmAttr(ev, "due_at") ?? "0") * 1000;
          return words(p, f, due);
        }}
        mockPreview={(b) => {
          const p = BigInt((b.msg as { borrow: { amount: string } }).borrow.amount);
          return words(p, fee(cfg, p), Date.now() + cfg.loan_term_secs * 1000);
        }}
        result={(ev) => <P>Loan #{wasmAttr(ev, "loan_id")} is open. The money is in your address.</P>}
      />
    </>
  );
}

// ---------- repay ----------

function RepayPanel({ w, d, onDone }: { w: WalletState; d: Account; onDone: () => void }) {
  const open = d.loans.filter((l) => l.status === "active" || l.status === "defaulted").sort((a, b) => tsToMs(a.due_at) - tsToMs(b.due_at));
  const [id, setId] = useState<number | null>(open[0]?.id ?? null);
  // the loan just repaid: keeps the Action (and its receipt) mounted after the reload empties `open`
  const [held, setHeld] = useState<Loan | null>(null);
  const loan = open.find((l) => l.id === id) ?? open[0] ?? held;
  if (!loan) return <p class="muted">Nothing to repay. Every loan on this ME ID is settled.</p>;
  const owed = BigInt(loan.principal) + BigInt(loan.fee) - BigInt(loan.repaid);
  const build = (): Built => ({ msg: { repay: { loan_id: loan.id } }, funds: [{ denom: DENOM, amount: owed.toString() }], memo: memo("repay") });
  const describe = (ev: TxEvent[]) => {
    const closed = wasmAttr(ev, "closed") === "true";
    const onTime = wasmAttr(ev, "on_time") === "true";
    const promotion = wasmAttr(ev, "promotion") ?? "none";
    const status = wasmAttr(ev, "status");
    return (
      <>
        <P>
          You pay <strong>{mecNumber(wasmAttr(ev, "paid") ?? owed)} MEC</strong> and loan #{loan.id} is {closed ? "fully repaid" : `left owing ${mecNumber(wasmAttr(ev, "remaining") ?? "0")} MEC`}.
        </P>
        {status === "recovered" && <P>This settles a defaulted loan: the ME ID unfreezes at tier 0. The default stays on the record.</P>}
        {closed && status !== "recovered" && (
          <P>
            {wasmAttr(ev, "default_booked") === "true"
              ? PROMOTION_WORDS.default_booked
              : onTime
                ? PROMOTION_WORDS[promotion]
                : "It's past the due time, so it counts as late: the tier drops by one."}
          </P>
        )}
        <P>
          Afterwards: tier {wasmAttr(ev, "tier")}, score {wasmAttr(ev, "score")}.
        </P>
      </>
    );
  };
  return (
    <>
      {open.length ? (
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend class="label">Which loan</legend>
        <ul class="rows">
          {open.map((l) => {
            const due = tsToMs(l.due_at);
            const o = BigInt(l.principal) + BigInt(l.fee) - BigInt(l.repaid);
            return (
              <li>
                <label style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44, cursor: "pointer" }}>
                  <input type="radio" name="loan" checked={l.id === loan.id} onChange={() => setId(l.id)} />
                  <span>
                    #{l.id} · owes {mecNumber(o)} MEC
                    <br />
                    <span class={`small ${l.status === "defaulted" ? "bad" : due < Date.now() ? "warn" : "muted"}`}>
                      {l.status === "defaulted" ? "Defaulted: repaying unfreezes the ME ID" : due < Date.now() ? `Was due ${relative(due)}: late` : `Due ${when(due)}, ${relative(due)}`}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
      ) : (
        <p class="muted">Nothing else to repay. Every loan on this ME ID is settled.</p>
      )}
      <Action
        w={w}
        contract={api().contract}
        build={build}
        check={`Check repaying #${loan.id}`}
        confirm="Repay in wallet"
        finalOnceDone={!open.length}
        onDone={() => {
          setHeld(loan);
          onDone();
        }}
        describe={describe}
        mockPreview={() => (
          <>
            <P>
              You pay <strong>{mecNumber(owed)} MEC</strong> and loan #{loan.id} is fully repaid.
            </P>
            <P>
              {tsToMs(loan.due_at) < Date.now() ? "It's past the due time, so it counts as late." : "On time. Whether the tier moves depends on the conditions shown on your score page."}
            </P>
          </>
        )}
        result={(ev) => <P>{wasmAttr(ev, "status") === "recovered" ? "Recovered. The ME ID is unfrozen." : PROMOTION_WORDS[wasmAttr(ev, "default_booked") === "true" ? "default_booked" : (wasmAttr(ev, "promotion") ?? "none")] ?? "Repaid."}</P>}
      />
    </>
  );
}

// ---------- vault ----------

function VaultPanel({ w, d, onDone }: { w: WalletState; d: Account; onDone: () => void }) {
  const [mode, setMode] = useState<"fund" | "withdraw">("fund");
  const [v, setV] = useState("");
  const bal = BigInt(d.vault);
  const build = (): Built | { invalid: string } => {
    const u = parseMec(v);
    if (u === null || u <= 0n) return { invalid: "Enter an amount, like 0.05." };
    return mode === "fund"
      ? { msg: { fund_vault: {} }, funds: [{ denom: DENOM, amount: u.toString() }], memo: memo("fund vault") }
      : { msg: { withdraw_vault: { amount: u.toString() } }, funds: [], memo: memo("withdraw vault") };
  };
  return (
    <>
      <p>
        MEC you set aside so Rillo's keeper (an automated script, not AI) repays your loan in the last {duration(d.cfg.autorepay_window_secs)} before
        it's due. The money can only go to your loans or back to you. Once a loan is past grace, it stays put until the keeper settles that loan.
        {d.cfg.autorepay_window_secs < KEEPER_EVERY_SECS && (
          <>
            {" "}
            On this testnet demo the keeper runs every {duration(KEEPER_EVERY_SECS)} at best, and sometimes hours late, so repay yourself if being on
            time matters.
          </>
        )}
      </p>
      <ul class="rows">
        <li>
          <span class="k">In the vault</span>
          <span class="v">{mecNumber(bal)} MEC</span>
        </li>
      </ul>
      <div class="segmented" role="group" aria-label="Add or take out" style={{ margin: "16px 0" }}>
        {(["fund", "withdraw"] as const).map((m) => (
          <button type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
            {m === "fund" ? "Add" : "Take out"}
          </button>
        ))}
      </div>
      <AmountField id="vault-amt" label="How much" value={v} set={setV} max={mode === "withdraw" ? bal : undefined} />
      <Action
        w={w}
        contract={api().contract}
        build={build}
        check="Check"
        confirm={mode === "fund" ? "Add in wallet" : "Take out in wallet"}
        onDone={onDone}
        describe={(ev) => (
          <P>
            {mode === "fund" ? `${mecNumber(wasmAttr(ev, "amount") ?? "0")} MEC goes into the vault, making ${mecNumber(wasmAttr(ev, "balance") ?? "0")} MEC.` : `${mecNumber(wasmAttr(ev, "amount") ?? "0")} MEC comes back to your address.`}
          </P>
        )}
        mockPreview={(b) => <P>{mode === "fund" ? `${mecNumber(b.funds[0].amount)} MEC goes into the vault.` : `${mecNumber((b.msg as { withdraw_vault: { amount: string } }).withdraw_vault.amount)} MEC comes back to your address.`}</P>}
      />
    </>
  );
}

// ---------- agents ----------

function AgentsPanel({ w, d, onDone }: { w: WalletState; d: Account; onDone: () => void }) {
  const live = d.lines.filter((l) => !l.revoked);
  const waiting = d.offers.filter((o) => tsToMs(o.accept_by) > Date.now());
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [agent, setAgent] = useState("");
  const [cap, setCap] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const target = editing ?? agent.trim();
  const build = (kind: "open" | "update" | "revoke" | "cancel") => (): Built | { invalid: string } => {
    if (kind === "revoke") return { msg: { revoke_agent_line: { agent: target } }, funds: [], memo: memo("revoke agent line") };
    if (kind === "cancel") return { msg: { cancel_agent_line: { agent: cancelling ?? "" } }, funds: [], memo: memo("cancel agent line offer") };
    if (!isMeAddress(target)) return { invalid: "Enter the agent's ME address (me1…, 41 characters)." };
    const c = parseMec(cap);
    if (c === null || c <= 0n) return { invalid: "Enter the most the agent may owe at once, like 0.05." };
    const body = { agent: target, cap: c.toString(), expires_at: null };
    return { msg: kind === "open" ? { open_agent_line: body } : { update_agent_line: body }, funds: [], memo: memo(`${kind} agent line`) };
  };
  return (
    <>
      <p>
        An AI agent borrows for you, up to a cap you set. The agent gets the money; the debt is yours and counts against your limit. You offer the
        line, and it goes live when the agent accepts it with its own key. Close it any time.
      </p>
      {waiting.length > 0 && (
        <ul class="rows" aria-label="Offers waiting for their agent">
          {waiting.map((o) => (
            <li>
              <span class="k">
                <Addr value={o.agent} />
                <br />
                <span class="small">waiting for the agent to accept, until {when(tsToMs(o.accept_by))}</span>
              </span>
              <span class="v">
                cap {mecNumber(o.cap)} MEC
                <small>
                  <button class="linkbtn small" onClick={() => setCancelling(o.agent)}>
                    Cancel offer
                  </button>
                </small>
              </span>
            </li>
          ))}
        </ul>
      )}
      {cancelling && (
        <Action
          w={w}
          contract={api().contract}
          build={build("cancel")}
          check="Check cancelling this offer"
          confirm="Cancel in wallet"
          onDone={() => (setCancelling(null), onDone())}
          describe={() => <P>The offer is withdrawn: the agent can no longer accept it.</P>}
          mockPreview={() => <P>The offer is withdrawn: the agent can no longer accept it.</P>}
        />
      )}
      {live.length > 0 && (
        <ul class="rows" aria-label="Your agent lines">
          {live.map((l) => (
            <li>
              <span class="k">
                <Addr value={l.agent} />
                <br />
                <span class="small">opened {relative(tsToMs(l.opened_at))}</span>
              </span>
              <span class="v">
                owes {mecNumber(l.outstanding)} of {mecNumber(l.cap)} MEC
                <small>
                  <button class="linkbtn small" onClick={() => (setEditing(l.agent), setCap(mecNumber(l.cap, 8)))}>
                    Change or close
                  </button>
                </small>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div style={{ marginTop: 12 }}>
        {editing ? (
          <p class="small">
            Changing the line for <Addr value={editing} />.{" "}
            <button class="linkbtn small" onClick={() => setEditing(null)}>
              Open a new line instead
            </button>
          </p>
        ) : (
          <div>
            <label class="label" for="agent-addr">
              Agent's address
            </label>
            <div class="field" style={{ marginTop: 6 }}>
              <input id="agent-addr" class="mono" type="text" autocomplete="off" autocapitalize="off" spellcheck={false} placeholder="me1…" value={agent} onInput={(e) => setAgent((e.target as HTMLInputElement).value)} />
            </div>
          </div>
        )}
        <div style={{ marginTop: 12 }}>
          <AmountField id="agent-cap" label="Cap: the most it may owe at once" value={cap} set={setCap} />
        </div>
      </div>
      <Action
        w={w}
        contract={api().contract}
        build={build(editing ? "update" : "open")}
        check={editing ? "Check the new cap" : "Check this offer"}
        confirm={editing ? "Change in wallet" : "Offer in wallet"}
        risk="Only give a line to an agent you control. Anything it borrows, you owe."
        onDone={onDone}
        describe={(ev) =>
          editing ? (
            <P>
              The agent can borrow up to {mecNumber(wasmAttr(ev, "cap") ?? "0")} MEC at once. Each loan counts against your own limit and is due
              from you.
            </P>
          ) : (
            <P>
              Offered: once the agent accepts with its own key, it can borrow up to {mecNumber(wasmAttr(ev, "cap") ?? "0")} MEC at once, owed by
              you. Until then nothing can be borrowed.
            </P>
          )
        }
        mockPreview={() => <P>Once the agent accepts, it can borrow up to {cap || "the cap"} MEC at once, owed by you.</P>}
      />
      {editing && (
        <div style={{ marginTop: 12 }}>
          <Action
            w={w}
            contract={api().contract}
            build={build("revoke")}
            check="Check closing this line"
            confirm="Close in wallet"
            onDone={() => (setEditing(null), onDone())}
            describe={(ev) => (
              <P>
                The line closes now: the agent can't borrow again. It still owes {mecNumber(wasmAttr(ev, "outstanding") ?? "0")} MEC, which stays on
                your ME ID until repaid.
              </P>
            )}
            mockPreview={() => <P>The line closes now and the agent can't borrow again.</P>}
          />
        </div>
      )}
    </>
  );
}

// ---------- commitment ----------

interface FixedDeposit {
  id: string;
  account: string;
  principal: { denom: string; amount: string };
  end_time: string;
  /** Whether a contract can read it. med v2.0.20 lets contracts read only deposits made with
   * MsgDoFixedDepositForSctPrompt (me-hub d5d0e10c app/keepers/wasm_me_query.go); the LCD serves
   * the same lookup at fixed_deposit_for_sct_prompt/<id>. A node without that route (older med,
   * mainnet 1e9eff8) answers 501, and there the old query still serves contracts. */
  readable: boolean;
}

async function sctReadable(id: string): Promise<boolean> {
  const r = await fetch(`${LCD}/metaearth/wstaking/fixed_deposit_for_sct_prompt/${encodeURIComponent(id)}`);
  return r.ok || r.status === 501 || r.status === 404;
}

function CommitPanel({ w, d, address, onDone }: { w: WalletState; d: Account; address: string; onDone: () => void }) {
  const cfg = d.cfg;
  // 0.4.6: the record says whether a commitment counts now; the bonus lasts while ME holds the deposit
  const counts = !!d.credit?.record.commitment_verified;
  const held = useAsync(() => (d.credit ? api().commitment(d.credit.did) : Promise.resolve(null)), [d.credit?.did]);
  const deps = useAsync(async (): Promise<FixedDeposit[]> => {
    // nothing to read while a commitment counts, and mock mode has no deposits
    if (api().mock || counts) return [];
    // me-hub proto/metaearth/wstaking/query.proto: FixedDepositByAcct, query_type NOT_EXPIRED
    const r = await fetch(`${LCD}/metaearth/wstaking/fixed_deposit_by_acct/${address}/NOT_EXPIRED`);
    if (!r.ok) throw new Error("Couldn't read your fixed deposits from the chain.");
    const list = ((await r.json()) as { FixedDeposit: Omit<FixedDeposit, "readable">[] }).FixedDeposit ?? [];
    return Promise.all(list.map(async (f) => ({ ...f, readable: await sctReadable(f.id).catch(() => false) })));
  }, [address]);
  const [id, setId] = useState<string | null>(null);
  const until = held.state === "ok" && held.data ? Number(held.data.locked_until) / 1e6 : null;
  if (counts)
    return (
      <p>
        Your commitment counts: +30 to the score{until ? ` until ${when(until)}, when ME releases the deposit` : " while ME holds the deposit"}. After
        that the +30 drops off, and a new locked deposit brings it back.
      </p>
    );
  const min = BigInt(cfg.commitment_min_amount);
  const renewal = held.state === "ok" && !!held.data;
  return (
    <>
      <p>
        Show an ME fixed deposit of {mecNumber(min)} MEC or more, locked at least one more loan term: +30 score for as long as ME holds it
        {renewal ? ". Your earlier one has unlocked, so this renews it." : ", and tier 0 becomes tier 1 the first time."} The contract only reads it.
      </p>
      {!api().mock && (
        <p class="small muted">
          ME Hub v2.0.20 lets a contract read only fixed deposits made with its newer message. Meta Earth Wallet 3.5.10 still makes the
          older kind, so make the deposit with ME's own command line instead:{" "}
          <code class="mono">med tx wstaking deposit-fixed-for-sct-prompt {String(min)}umec 1</code> (amount in umec, term in days).
        </p>
      )}
      {deps.state === "loading" && <Loading what="your fixed deposits" />}
      {deps.state === "error" && <ReadError error={deps.error} retry={deps.reload} what="your fixed deposits" />}
      {deps.state === "ok" &&
        (deps.data.length === 0 ? (
          <p class="muted">
            {api().mock ? "Sample data has no fixed deposits." : "No locked fixed deposit on this address."}
          </p>
        ) : (
          <>
            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <legend class="label">Which deposit</legend>
              <ul class="rows">
                {deps.data.map((f) => {
                  const big = f.principal.denom === cfg.commitment_denom && BigInt(f.principal.amount) >= min;
                  const ok = big && f.readable;
                  return (
                    <li>
                      <label style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44 }}>
                        <input type="radio" name="fd" checked={id === f.id} disabled={!ok} onChange={() => setId(f.id)} />
                        <span>
                          #{f.id} · {mecNumber(f.principal.amount)} MEC
                          <br />
                          <span class={`small ${ok ? "muted" : "warn"}`}>
                            {ok
                              ? `locked until ${when(Date.parse(f.end_time))}`
                              : !big
                                ? `below the ${mecNumber(min)} MEC minimum`
                                : "made with ME's older deposit message, which contracts can't read since ME Hub v2.0.20"}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
            <Action
              w={w}
              contract={api().contract}
              build={() => (id ? { msg: { verify_commitment: { fixed_deposit_id: Number(id) } }, funds: [], memo: memo("verify commitment") } : { invalid: "Choose a deposit." })}
              check="Check this deposit"
              confirm="Prove in wallet"
              onDone={onDone}
              describe={(ev) => (
                <P>
                  Your score becomes {wasmAttr(ev, "score")} and your tier {wasmAttr(ev, "tier")}. The +30 counts until{" "}
                  {when(Number(wasmAttr(ev, "locked_until") ?? "0") * 1000)}. The deposit stays where it is.
                </P>
              )}
            />
          </>
        ))}
    </>
  );
}

import { useState } from "preact/hooks";
import { api } from "../contract/api";
import type { AgentLine, Config, CreditResponse, Loan } from "../contract/types";
import { useWallet, Connect, WhoBar, Action, type Built, type WalletState } from "../wallet/flow";
import { useAsync, href } from "../lib/hooks";
import { mecNumber, parseMec, when, relative, duration, isMeAddress, tsToMs } from "../lib/format";
import { wasmAttr, type TxEvent } from "../lib/lcd";
import { DENOM, LCD } from "../config";
import { Notice, Loading, ReadError, Addr, MockTag } from "../components/ui";
import { PROMOTION_WORDS } from "../contract/promotion";
import type { MeId } from "../lib/lcd";

interface Account {
  me: MeId | null;
  cfg: Config;
  credit?: CreditResponse;
  loans: Loan[];
  vault: string;
  lines: AgentLine[];
  balance: bigint;
}

async function loadAccount(address: string): Promise<Account> {
  const a = api();
  const [me, cfg, balance] = await Promise.all([a.meId(address), a.config(), a.balance(address)]);
  if (!me) return { me, cfg, loans: [], vault: "0", lines: [], balance };
  const [credit, loans, vault, lines] = await Promise.all([
    a.creditByAddress(address).catch(() => undefined),
    a.loansByDid(me.did),
    a.vault(me.did).catch(() => "0"),
    a.agentLinesByDid(me.did).catch(() => []),
  ]);
  return { me, cfg, credit, loans, vault, lines, balance };
}

const TABS = ["Borrow", "Repay", "More"] as const;
type Tab = (typeof TABS)[number];

export default function Borrow() {
  const w = useWallet("borrower");
  const a = api();
  const address = w.signer?.address ?? w.sampleAddress;
  return (
    <>
      <section class="section">
        <h1>
          Borrow{a.mock && <MockTag />}
        </h1>
        <p class="lede">Borrow against your ME ID, repay, and manage what your AI agents can borrow for you.</p>
      </section>
      <section class="section">{address ? <Signed w={w} address={address} /> : <Connect w={w} needsMeId />}</section>
    </>
  );
}

function Signed({ w, address }: { w: WalletState; address: string }) {
  const acc = useAsync(() => loadAccount(address), [address]);
  const [picked, setTab] = useState<Tab | null>(null);
  if (acc.state === "loading") return <Loading what="your account" />;
  if (acc.state === "error") return <ReadError error={acc.error} retry={acc.reload} what="your account" />;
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
      {!d.me ? (
        <Notice tone="warn" title="This address has no ME ID.">
          <p>
            Rillo lends only to verified people. <a href={href({ name: "start" })}>Get a free testnet ME ID</a> for this address, then come
            back. Lending doesn't need one: <a href={href({ name: "lend" })}>go to Lend</a>.
          </p>
        </Notice>
      ) : d.me.level < d.cfg.min_kyc_level ? (
        <Notice tone="warn" title="This ME ID can't borrow yet.">
          <p>
            It's at level {d.me.level}; borrowing needs level {d.cfg.min_kyc_level} (Advanced Verification). Apply for it on{" "}
            <a href={href({ name: "start" })}>ME's faucet page</a>, in the Testnet ME ID tab.
          </p>
        </Notice>
      ) : !d.me.active ? (
        <Notice tone="bad" title="This ME ID isn't active.">
          <p>ME has deactivated it, so it can't borrow. Repaying still works.</p>
        </Notice>
      ) : null}

      {d.me && d.credit && (
        <>
          <ul class="rows" style={{ marginTop: 12 }}>
            <li>
              <span class="k">Tier and limit</span>
              <span class="v">
                Tier {d.credit.record.tier} · {mecNumber(d.credit.limit)} MEC
                <small>
                  <a href={href({ name: "score", address })}>See the ladder</a>
                </small>
              </span>
            </li>
            <li>
              <span class="k">You can borrow</span>
              <span class={`v ${d.credit.frozen ? "bad" : ""}`}>{d.credit.frozen ? "Frozen" : `${mecNumber(d.credit.available)} MEC`}</span>
            </li>
            <li>
              <span class="k">Owed now</span>
              <span class={`v ${active.length && tsToMs(active[0].due_at) < Date.now() ? "bad" : ""}`}>
                {mecNumber(d.credit.record.outstanding)} MEC
                {active.length > 0 && (
                  <small>
                    {tsToMs(active[0].due_at) < Date.now() ? "Was due" : "Due"} {when(tsToMs(active[0].due_at))}, {relative(tsToMs(active[0].due_at))}
                  </small>
                )}
              </span>
            </li>
          </ul>

          <div role="tablist" class="tabs" aria-label="What to do" style={{ marginTop: 16 }} onKeyDown={onTabKey}>
            {TABS.map((t) => (
              <button role="tab" aria-selected={t === tab} tabIndex={t === tab ? 0 : -1} aria-controls={`panel-${t}`} id={`tab-${t}`} onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} style={{ paddingTop: 16 }}>
            {tab === "Borrow" && <BorrowPanel w={w} d={d} onDone={reload} />}
            {tab === "Repay" && <RepayPanel w={w} d={d} onDone={reload} />}
            {tab === "More" && (
              <>
                <h3 class="label">Your vault</h3>
                <VaultPanel w={w} d={d} onDone={reload} />
                <h3 class="label" style={{ marginTop: 32 }}>Agent lines</h3>
                <AgentsPanel w={w} d={d} onDone={reload} />
                <h3 class="label" style={{ marginTop: 32 }}>Prove a commitment</h3>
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
const fee = (cfg: Config, principal: bigint) => (principal * BigInt(cfg.fee_bps)) / 10_000n;

// ---------- borrow ----------

function BorrowPanel({ w, d, onDone }: { w: WalletState; d: Account; onDone: () => void }) {
  const [v, setV] = useState("");
  const cfg = d.cfg;
  const avail = BigInt(d.credit!.available);
  // the limit covers principal + fee
  const maxPrincipal = (avail * 10_000n) / (10_000n + BigInt(cfg.fee_bps));
  const build = (): Built | { invalid: string } => {
    const u = parseMec(v);
    if (u === null || u <= 0n) return { invalid: "Enter an amount, like 0.1." };
    return { msg: { borrow: { amount: u.toString() } }, funds: [], memo: memo("borrow") };
  };
  const words = (principal: bigint, f: bigint, dueMs: number) => (
    <>
      <P>
        You get <strong>{mecNumber(principal)} MEC</strong> now.
      </P>
      <P>
        You owe <strong>{mecNumber(principal + f)} MEC</strong> (a {cfg.fee_bps / 100}% fee of {mecNumber(f)} MEC) by{" "}
        <strong>{when(dueMs)}</strong>, {relative(dueMs)}.
      </P>
      <P>
        {d.credit!.record.tier >= cfg.limit_ladder.length - 1
          ? "You're on the top tier, so this loan can't move you up."
          : principal * 10_000n >= BigInt(d.credit!.limit) * BigInt(cfg.min_utilization_bps)
            ? `Big enough to count toward moving up, if you repay on time and keep it at least ${duration(cfg.min_promotion_age_secs)}.`
            : `Too small to move you up: a promotion needs a loan of at least ${mecNumber((BigInt(d.credit!.limit) * BigInt(cfg.min_utilization_bps)) / 10_000n)} MEC (${cfg.min_utilization_bps / 100}% of your limit). Repaying it on time still raises your score.`}
      </P>
      <P>
        After that you have {duration(cfg.grace_secs)} of grace. Paying in the grace period counts as late and costs a tier. After it, the loan
        can be marked defaulted, which freezes this ME ID.
      </P>
    </>
  );
  return (
    <>
      <AmountField
        id="borrow-amt"
        label="How much"
        value={v}
        set={setV}
        max={maxPrincipal}
        hint={`Up to ${mecNumber(maxPrincipal)} MEC: your available ${mecNumber(avail)} MEC covers the loan and its ${cfg.fee_bps / 100}% fee.`}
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
  if (!open.length) return <p class="muted">Nothing to repay. Every loan on this ME ID is settled.</p>;
  const loan = open.find((l) => l.id === id) ?? open[0];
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
        {closed && status !== "recovered" && <P>{onTime ? PROMOTION_WORDS[promotion] : "It's past the due time, so it counts as late: the tier drops by one."}</P>}
        <P>
          Afterwards: tier {wasmAttr(ev, "tier")}, score {wasmAttr(ev, "score")}.
        </P>
      </>
    );
  };
  return (
    <>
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
      <Action
        w={w}
        contract={api().contract}
        build={build}
        check={`Check repaying #${loan.id}`}
        confirm="Repay in wallet"
        onDone={onDone}
        describe={describe}
        mockPreview={() => (
          <>
            <P>
              You pay <strong>{mecNumber(owed)} MEC</strong> and loan #{loan.id} is fully repaid.
            </P>
            <P>
              {tsToMs(loan.due_at) < Date.now() ? "It's past the due time, so it counts as late." : "On time. Whether the tier moves depends on the three locks on your score page."}
            </P>
          </>
        )}
        result={(ev) => <P>{wasmAttr(ev, "status") === "recovered" ? "Recovered. The ME ID is unfrozen." : PROMOTION_WORDS[wasmAttr(ev, "promotion") ?? "none"] ?? "Repaid."}</P>}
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
        The vault holds MEC set aside for your repayments. A keeper can use it to repay your loans on time, in the{" "}
        {duration(d.cfg.autorepay_window_secs)} before each is due. It can only go to your loans or back to you.
      </p>
      <ul class="rows">
        <li>
          <span class="k">In the vault</span>
          <span class="v">{mecNumber(bal)} MEC</span>
        </li>
      </ul>
      <div class="chips" role="radiogroup" aria-label="Add or take out" style={{ marginTop: 8 }}>
        {(["fund", "withdraw"] as const).map((m) => (
          <label style={{ display: "inline-flex", gap: 8, alignItems: "center", minHeight: 44 }}>
            <input type="radio" name="vmode" checked={mode === m} onChange={() => setMode(m)} />
            {m === "fund" ? "Add to the vault" : "Take out"}
          </label>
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
  const [agent, setAgent] = useState("");
  const [cap, setCap] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const target = editing ?? agent.trim();
  const build = (kind: "open" | "update" | "revoke") => (): Built | { invalid: string } => {
    if (kind === "revoke") return { msg: { revoke_agent_line: { agent: target } }, funds: [], memo: memo("revoke agent line") };
    if (!isMeAddress(target)) return { invalid: "Enter the agent's ME address (me1…, 41 characters)." };
    const c = parseMec(cap);
    if (c === null || c <= 0n) return { invalid: "Enter the most the agent may owe at once, like 0.05." };
    const body = { agent: target, cap: c.toString(), expires_at: null };
    return { msg: kind === "open" ? { open_agent_line: body } : { update_agent_line: body }, funds: [], memo: memo(`${kind} agent line`) };
  };
  return (
    <>
      <p>
        Let an AI agent borrow for you, up to a cap. The money goes to the agent; the debt is yours, on your ME ID and your limit. You can lower
        the cap or close the line any time.
      </p>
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
        check={editing ? "Check the new cap" : "Check this line"}
        confirm={editing ? "Change in wallet" : "Open in wallet"}
        risk="Only give a line to an agent you control. Anything it borrows, you owe."
        onDone={onDone}
        describe={(ev) => (
          <P>
            The agent can borrow up to {mecNumber(wasmAttr(ev, "cap") ?? "0")} MEC at once. Each loan counts against your own limit and is due from
            you.
          </P>
        )}
        mockPreview={() => <P>The agent can borrow up to {cap || "the cap"} MEC at once, owed by you.</P>}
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
}

function CommitPanel({ w, d, address, onDone }: { w: WalletState; d: Account; address: string; onDone: () => void }) {
  const cfg = d.cfg;
  const deps = useAsync(async (): Promise<FixedDeposit[]> => {
    if (api().mock) return [];
    // me-hub proto/metaearth/wstaking/query.proto: FixedDepositByAcct, query_type NOT_EXPIRED
    const r = await fetch(`${LCD}/metaearth/wstaking/fixed_deposit_by_acct/${address}/NOT_EXPIRED`);
    if (!r.ok) throw new Error("Couldn't read your fixed deposits from the chain.");
    return ((await r.json()) as { FixedDeposit: FixedDeposit[] }).FixedDeposit ?? [];
  }, [address]);
  const [id, setId] = useState<string | null>(null);
  if (d.credit?.record.commitment_verified) return <p>This ME ID already used its commitment bonus (+30 to the score).</p>;
  const min = BigInt(cfg.commitment_min_amount);
  return (
    <>
      <p>
        Prove you have MEC locked in an ME fixed deposit of at least {mecNumber(min)} MEC that hasn't ended. It adds 30 to your score once and,
        from tier 0, unlocks tier 1. Nothing moves: the contract only reads the deposit.
      </p>
      {deps.state === "loading" && <Loading what="your fixed deposits" />}
      {deps.state === "error" && <ReadError error={deps.error} retry={deps.reload} what="your fixed deposits" />}
      {deps.state === "ok" &&
        (deps.data.length === 0 ? (
          <p class="muted">
            {api().mock ? "Sample data has no fixed deposits." : "This address has no active fixed deposit."} You can make one in the Meta Earth
            Wallet, under staking, as a fixed-term deposit.
          </p>
        ) : (
          <>
            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <legend class="label">Which deposit</legend>
              <ul class="rows">
                {deps.data.map((f) => {
                  const ok = f.principal.denom === cfg.commitment_denom && BigInt(f.principal.amount) >= min;
                  return (
                    <li>
                      <label style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44 }}>
                        <input type="radio" name="fd" checked={id === f.id} disabled={!ok} onChange={() => setId(f.id)} />
                        <span>
                          #{f.id} · {mecNumber(f.principal.amount)} MEC
                          <br />
                          <span class={`small ${ok ? "muted" : "warn"}`}>{ok ? `locked until ${when(Date.parse(f.end_time))}` : `below the ${mecNumber(min)} MEC minimum`}</span>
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
                  Your score becomes {wasmAttr(ev, "score")} and your tier {wasmAttr(ev, "tier")}. The deposit stays where it is.
                </P>
              )}
            />
          </>
        ))}
    </>
  );
}

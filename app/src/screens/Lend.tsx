import { useState } from "preact/hooks";
import { api } from "../contract/api";
import type { Config, LenderResponse, PoolResponse, TrancheKind } from "../contract/types";
import { useWallet, Connect, WhoBar, Action, type Built, type WalletState } from "../wallet/flow";
import { useAsync, href } from "../lib/hooks";
import { duration, mecNumber, parseMec, pct, tsToMs, when } from "../lib/format";
import { TERMS } from "../contract/terms";
import { wasmAttr } from "../lib/lcd";
import { DENOM, RUN_LENDER } from "../config";
import { Loading, ReadError, Notice } from "../components/ui";

const VIRTUAL_SHARES = 1_000_000n; // pool.rs: the same offsets the contract uses
const VIRTUAL_ASSETS = 1n;

export default function Lend() {
  const w = useWallet("lender");
  const address = w.signer?.address ?? w.sampleAddress ?? w.watching;
  const lookFirst = RUN_LENDER ? { address: RUN_LENDER, who: "the lender from the recorded run" } : undefined;
  // the heading is drawn by app.tsx so it paints before this chunk loads
  return <section>{address ? <Position w={w} address={address} /> : <Connect w={w} needsMeId={false} lookFirst={lookFirst} />}</section>;
}

function Position({ w, address }: { w: WalletState; address: string }) {
  const a = api();
  const s = useAsync(async () => {
    const [lender, pool, cfg, flows, balance] = await Promise.all([a.lender(address), a.pool(), a.config(), a.lenderFlows(address), a.balance(address)]);
    return { lender, pool, cfg, flows, balance };
  }, [address]);
  const [layer, setLayer] = useState<TrancheKind>("senior");
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [v, setV] = useState("");
  // after an action, reload keeps the form (and the action's result) on screen
  if (s.state === "error") return <ReadError error={s.error} retry={s.reload} what="your position" />;
  if (!s.data) return <Loading what="your position" />;
  const { lender, pool, cfg, flows, balance } = s.data;
  const value = (l: TrancheKind) => BigInt(l === "senior" ? lender.senior_value : lender.first_loss_value);
  const shares = (l: TrancheKind) => BigInt(l === "senior" ? lender.senior_shares : lender.first_loss_shares);
  const earned = (l: TrancheKind) =>
    l === "senior" ? value(l) + flows.withdrawnSenior - flows.depositedSenior : value(l) + flows.withdrawnFirst - flows.depositedFirst;
  const has = shares("senior") > 0n || shares("first_loss") > 0n;
  const unlocks = (l: TrancheKind) => {
    const t = l === "senior" ? lender.senior_unlocks_at : lender.first_loss_unlocks_at;
    return t ? tsToMs(t) : 0;
  };
  const impaired = (l: TrancheKind) => (l === "senior" ? pool.senior : pool.first_loss).unrecovered_loss !== "0";

  const build = (): Built | { invalid: string } => {
    const u = parseMec(v);
    if (u === null || u <= 0n) return { invalid: "Enter an amount, like 0.05." };
    if (mode === "deposit") return { msg: { deposit: { tranche: layer } }, funds: [{ denom: DENOM, amount: u.toString() }], memo: "rillo app: deposit" };
    const sh = sharesFor(pool, layer, u, shares(layer), value(layer));
    if (sh === 0n) return { invalid: "That's less than one share. Enter a larger amount." };
    return { msg: { withdraw: { tranche: layer, shares: sh.toString() } }, funds: [], memo: "rillo app: withdraw" };
  };

  return (
    <>
      <WhoBar w={w} extra={<span class="muted">{mecNumber(balance)} MEC in this address</span>} />
      <h2 style={{ marginTop: 32, marginBottom: 12 }}>Your position</h2>
      {has ? (
        <ul class="rows">
          {(["senior", "first_loss"] as const).map((l) => (
            <li>
              <span class="k">{l === "senior" ? "Senior" : "First-loss"}</span>
              <span class="v">
                {mecNumber(value(l))} MEC
                <small class={earned(l) < 0n ? "bad" : earned(l) > 0n ? "good" : ""}>
                  {earned(l) >= 0n ? "earned" : "lost"} {mecNumber(earned(l) < 0n ? -earned(l) : earned(l), 6)} MEC so far
                </small>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p class="muted">Nothing deposited from this address yet.</p>
      )}

      <div class="segmented" role="group" aria-label="Deposit or withdraw" style={{ marginTop: 24 }}>
        {(["deposit", "withdraw"] as const).map((m) => (
          <button type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
            {m === "deposit" ? "Deposit" : "Withdraw"}
          </button>
        ))}
      </div>
      <h2 style={{ marginTop: 32, marginBottom: 12 }}>{mode === "deposit" ? "Choose a layer" : "From which layer"}</h2>
      <Layers pool={pool} cfg={cfg} layer={layer} setLayer={setLayer} />

      <label class="label" for="lend-amt">
        How much
      </label>
      <div class="field" style={{ marginTop: 6 }}>
        <input id="lend-amt" inputMode="decimal" type="text" autocomplete="off" value={v} onInput={(e) => setV((e.target as HTMLInputElement).value)} />
        <span style={{ alignSelf: "center" }}>MEC</span>
        {mode === "withdraw" && value(layer) > 0n && (
          <button class="linkbtn" type="button" onClick={() => setV(mecNumber(maxWithdraw(pool, value(layer)), 8).replace(/,/g, ""))}>
            Max
          </button>
        )}
      </div>
      {mode === "withdraw" && unlocks(layer) > Date.now() && (
        <p class="small" style={{ marginTop: 6 }}>
          Locked until {when(unlocks(layer))}: a deposit stays in for one loan term, so nobody can pass through just to collect a fee.
        </p>
      )}
      {mode === "deposit" && impaired(layer) && (
        <p class="small" style={{ marginTop: 6 }}>
          This layer took a loss that hasn't been repaid yet, so it takes no new money until it is: the repayment belongs to the lenders who
          took the loss.
        </p>
      )}
      {mode === "withdraw" && (
        <p class="small muted" style={{ marginTop: 6 }}>
          You can take out up to {mecNumber(maxWithdraw(pool, value(layer)))} MEC now: only money that isn't lent out can leave.
          {layer === "first_loss" && pool.pool.lent !== "0" ? ` While loans are out, first-loss must stay at least ${pct(cfg.min_junior_ratio_bps)} of the pool.` : ""}
        </p>
      )}
      <Action
        w={w}
        contract={a.contract}
        build={build}
        check={mode === "deposit" ? "Check this deposit" : "Check this withdrawal"}
        confirm={mode === "deposit" ? "Deposit in wallet" : "Withdraw in wallet"}
        risk={
          mode === "withdraw"
            ? undefined
            : layer === "first_loss"
              ? `Worst case: a default takes first-loss before anyone else, so you can lose part or all of this deposit. ${lock(cfg)} Rillo is unaudited.`
              : `${lock(cfg)} Rillo is unaudited.`
        }
        onDone={s.reload}
        describe={(ev) =>
          mode === "deposit" ? (
            <p>
              You put in <strong>{mecNumber(wasmAttr(ev, "amount") ?? "0")} MEC</strong> and get {layer === "senior" ? "senior" : "first-loss"} shares worth
              that much today. Their value rises as fees come in{layer === "first_loss" ? " and falls first if a loan defaults" : ""}.
            </p>
          ) : (
            <p>
              You get back <strong>{mecNumber(wasmAttr(ev, "amount") ?? "0")} MEC</strong> from your {layer === "senior" ? "senior" : "first-loss"} shares.
            </p>
          )
        }
        mockPreview={(b) => (
          <p>
            {mode === "deposit"
              ? `You put in ${mecNumber(b.funds[0].amount)} MEC and get ${layer === "senior" ? "senior" : "first-loss"} shares worth that much today. Their value moves with fees${layer === "first_loss" ? " and falls first in a default" : ""}.`
              : "You get back about the amount you entered."}{" "}
            On chain, the exact numbers come from the contract before you sign.
          </p>
        )}
      />
      <p class="small" style={{ marginTop: 16 }}>
        <a href={href({ name: "pool" })}>See who pays in a default</a>
      </p>
    </>
  );
}

/** share prices start at 1 (contract.rs share_price with no deposits), so price - 1 is the return since launch */
function returns(price: string) {
  const r = (Number(price) - 1) * 100;
  const t = Math.abs(r) < 0.005 ? "0%" : `${r > 0 ? "+" : "−"}${Math.abs(r).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
  return `${t} since launch`;
}

/** Deposits are locked one loan term, fixed at deposit (SECURITY.md A2). */
const lock = (cfg: Config) => `Your deposit stays in for one loan term (${duration(cfg.loan_term_secs)} on this demo, ${TERMS.termDays} days on mainnet).`;

function Layers({ pool, cfg, layer, setLayer }: { pool: PoolResponse; cfg: Config; layer: TrancheKind; setLayer: (l: TrancheKind) => void }) {
  const opt = (l: TrancheKind, title: string, body: string, size: string, price: string) => (
    <label
      class="choice">
      <input type="radio" name="layer" checked={layer === l} onChange={() => setLayer(l)} style={{ marginTop: 4 }} />
      <span>
        <strong>{title}</strong>
        <span class="small muted" style={{ display: "block" }}>
          {size} in this layer · {returns(price)}
        </span>
        <span style={{ display: "block", marginTop: 4 }}>{body}</span>
      </span>
    </label>
  );
  return (
    <div role="radiogroup" aria-label="Layer">
      {opt(
        "senior",
        "Senior",
        "Loses money only once defaults have used up the whole first-loss layer.",
        `${mecNumber(pool.senior.total_assets)} MEC`,
        pool.senior_share_price,
      )}
      {opt(
        "first_loss",
        "First-loss",
        `Takes defaults first. Earns ${cfg.junior_weight_bps / 10_000}× senior's fee share per MEC.`,
        `${mecNumber(pool.first_loss.total_assets)} MEC`,
        pool.first_loss_share_price,
      )}
      {!pool.new_loans_open && (
        <Notice tone="warn" title="New loans are paused right now.">
          <p>First-loss is below its {pct(cfg.min_junior_ratio_bps)} minimum. Deposits into first-loss reopen lending.</p>
        </Notice>
      )}
    </div>
  );
}

/** Shares to burn for about `amount`: the inverse of assets_for_shares in pool.rs, rounded down. */
function sharesFor(pool: PoolResponse, layer: TrancheKind, amount: bigint, held: bigint, heldValue: bigint): bigint {
  const t = layer === "senior" ? pool.senior : pool.first_loss;
  if (amount >= heldValue) return held;
  const s = (amount * (BigInt(t.total_shares) + VIRTUAL_SHARES)) / (BigInt(t.total_assets) + VIRTUAL_ASSETS);
  return s > held ? held : s;
}

const maxWithdraw = (pool: PoolResponse, value: bigint) => (value < BigInt(pool.pool.idle) ? value : BigInt(pool.pool.idle));

export type { LenderResponse };

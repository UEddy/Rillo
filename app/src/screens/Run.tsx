import { useEffect, useState } from "preact/hooks";
import { api } from "../contract/api";
import { ACTOR_LABEL, PHASES, phaseOf, type RunEntry } from "../contract/run";
import { Loading, ReadError, TxLink, Notice, Addr } from "../components/ui";
import { useAsync } from "../lib/hooks";
import { duration, when } from "../lib/format";
import { STEPS } from "../contract/run";

/** The steps that change the borrower's standing carry the weight; the rest are one line. */
const KEY: Record<string, "up" | "down"> = {
  underwriter_lower: "down",
  repay_on_time: "up",
  repay_late: "down",
  mark_default: "down",
  refused_frozen: "down",
  recover: "up",
  growth_repay: "up",
};

/** Elapsed time since a section's first step: 78 -> "1:18", 1506 -> "25:06", 34923 -> "9 h 42 min", 604800 -> "7 d 0 h". */
const clock = (secs: number) => {
  const s = Math.max(0, Math.round(secs));
  if (s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  const h = Math.floor(s / 3600);
  return h < 48 ? `${h} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(h / 24)} d ${h % 24} h`;
};

export function Run() {
  const a = api();
  const r = useAsync(() => a.run(), []);
  return (
    <div class="page">
      <div class="wrap">
        <h1>{a.mock ? "Sample run" : "Recorded run"}</h1>
        <p class="lead" style={{ marginTop: 12 }}>
          Every transaction on Rillo's testnet demo contract, read live from the chain. Loans here run 10 minutes instead of
          14 days. Open a section to see its steps.
          {a.mock && " Each step links to its transaction once the run is sent to testnet."}
        </p>
        {!a.mock && (
          <p class="small muted" style={{ marginTop: 8 }}>
            Contract <Addr value={a.contract} />
          </p>
        )}
        <div style={{ marginTop: 48 }}>
          {r.state === "loading" && <Loading what="the recorded run" />}
          {r.state === "error" && <ReadError error={r.error} retry={r.reload} what="the recorded run" />}
          {r.state === "ok" && <Timeline entries={r.data} />}
        </div>
      </div>
    </div>
  );
}

/** The lifecycle opens with the admin pausing and unpausing through the multisig: one folded row, so the loans come first. */
const ADMIN_STEPS = new Set(["ms_pause_propose", "ms_pause_vote", "ms_pause_execute", "refused_paused", "ms_unpause_propose", "refused_single_signer", "ms_unpause_vote", "ms_unpause_execute"]);

function Timeline({ entries }: { entries: RunEntry[] }) {
  // Every section folds; the lifecycle starts open, on a phone too, so the first screen shows transactions. A link to one section (?v=run#paylater) opens it and scrolls to it.
  const [open, setOpen] = useState<Set<string>>(() => new Set(["run", window.location.hash.slice(1)]));
  useEffect(() => {
    const go = () => {
      const id = window.location.hash.slice(1);
      if (!id) return;
      setOpen((s) => (s.has(id) ? s : new Set([...s, id])));
      // element ids carry a prefix: "app" alone would also name the page root
      requestAnimationFrame(() => document.getElementById(`run-${id}`)?.scrollIntoView());
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, [entries.length]);
  const toggle = (phase: string, isOpen: boolean) =>
    setOpen((s) => {
      if (s.has(phase) === isOpen) return s;
      const n = new Set(s);
      if (isOpen) n.add(phase);
      else n.delete(phase);
      return n;
    });
  if (entries.length === 0) {
    return (
      <>
        <Notice title="Not recorded on this contract yet.">
          <p>Each step appears here with its transaction as soon as the run is sent.</p>
        </Notice>
        <ol class="timeline" style={{ marginTop: 32 }}>
          {STEPS.filter((s) => (s.phase ?? "run") === "run").map((s) => (
            <li class={KEY[s.id] ? `key ${KEY[s.id]}` : ""}>
              <span class="when">{ACTOR_LABEL[s.actor]}</span>
              <span>
                <b>
                  <span class="mark" aria-hidden="true" />
                  {s.title}
                </b>
              </span>
              <span />
            </li>
          ))}
        </ol>
      </>
    );
  }
  const mock = api().mock;
  const total = entries.length;
  const span = (entries[entries.length - 1].timeMs - entries[0].timeMs) / 1000;
  const groups = PHASES.map((p) => ({ ...p, list: entries.filter((e) => phaseOf(e) === p.phase) })).filter((g) => g.list.length);
  return (
    <>
      <p class="label">
        {mock ? `${total} steps` : `${total} transactions`} over {duration(span)}, from {when(entries[0].timeMs)}
      </p>
      {groups.map((g) => {
        const t0 = g.list[0].timeMs;
        const row = (e: RunEntry) => {
              const key = e.step ? KEY[e.step.id] : undefined;
              return (
                <li class={`${key ? `key ${key}` : ""} ${!e.ok ? "refused" : ""}`}>
                  <span class="when num">
                    +{clock((e.timeMs - t0) / 1000)}
                    <br />
                    {e.step ? ACTOR_LABEL[e.step.actor] : ""}
                  </span>
                  <span>
                    <b>
                      <span class="mark" aria-hidden="true" />
                      {e.step?.title ?? e.memo}
                    </b>
                    <span class={`small ${!e.ok ? "bad" : "muted"}`} style={{ display: "block", marginTop: 2 }}>
                      {e.detail}
                    </span>
                    {e.reason && (
                      <span class="small reason" style={{ display: "block", marginTop: 6 }}>
                        Its reason, on chain: <q>{e.reason}</q>
                      </span>
                    )}
                    {e.erratum && (
                      <span class="small bad" style={{ display: "block", marginTop: 4 }}>
                        {e.erratum}
                      </span>
                    )}
                    {(key || !e.ok) && e.step?.why && (
                      <span class="small" style={{ display: "block", marginTop: 6 }}>
                        {e.step.why}
                      </span>
                    )}
                  </span>
                  {!mock && (
                    <span class="small">
                      <TxLink hash={e.hash}>Explorer</TxLink>
                    </span>
                  )}
                </li>
              );
        };
        const admin = g.list.filter((e) => e.step && ADMIN_STEPS.has(e.step.id));
        const list = (
          <ol class="timeline" style={{ marginTop: 16 }}>
            {g.list.map((e) => {
              if (admin.length < 2 || !admin.includes(e)) return row(e);
              if (e !== admin[0]) return null;
              const refused = admin.filter((x) => !x.ok).length;
              return (
                <li class="fold">
                  <details>
                    <summary>
                      <span class="when num">
                        +{clock((e.timeMs - t0) / 1000)}
                        <br />
                        Multisig
                      </span>
                      <b>
                        <span class="mark" aria-hidden="true" />
                        Paused and unpaused by the 2-of-3 multisig
                      </b>
                      <span class="small muted">
                        {admin.length} tx{refused ? `, ${refused} refused` : ""}
                      </span>
                    </summary>
                    <ol class="timeline">{admin.map(row)}</ol>
                  </details>
                </li>
              );
            })}
          </ol>
        );
        if (groups.length === 1) return <section style={{ marginTop: 40 }}>{list}</section>;
        return (
          <details
            class="run-phase"
            id={`run-${g.phase}`}
            open={open.has(g.phase)}
            onToggle={(ev) => toggle(g.phase, (ev.currentTarget as HTMLDetailsElement).open)}
          >
            <summary>
              <h2 class="h3">
                {g.title} <span class="num muted small">{g.list.length} tx</span>
              </h2>
            </summary>
            <p class="small muted" style={{ marginTop: 4 }}>
              {g.lead}
            </p>
            {list}
          </details>
        );
      })}
    </>
  );
}

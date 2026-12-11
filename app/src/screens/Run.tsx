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

/** 78 -> "1:18", 1506 -> "25:06": elapsed time since the first step. */
const clock = (secs: number) => {
  const s = Math.max(0, Math.round(secs));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function Run() {
  const a = api();
  const r = useAsync(() => a.run(), []);
  return (
    <div class="page">
      <div class="wrap">
        <h1>{a.mock ? "Sample run" : "Recorded run"}</h1>
        <p class="lead" style={{ marginTop: 12 }}>
          Every transaction this copy of Rillo has recorded, read from the chain: the deploy, one borrower start to finish on
          10-minute loans instead of 14 days, the same borrower in the web app, three upgrades, an ME fixed deposit, a bigger
          pool with gas paid by Rillo, a sample shop's pay-later contract deciding with the same record, a second wallet of the
          same person sharing that record, and the agents on their own runs. Tap a section to open it.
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

function Timeline({ entries }: { entries: RunEntry[] }) {
  // The lifecycle stays open; every other section folds, so the page stays short on a phone.
  // A link to one section (?v=run#paylater) opens it and scrolls to it once the run has loaded.
  const [open, setOpen] = useState<Set<string>>(() => new Set(["run", window.location.hash.slice(1)]));
  useEffect(() => {
    const go = () => {
      const id = window.location.hash.slice(1);
      if (!id) return;
      setOpen((s) => (s.has(id) ? s : new Set([...s, id])));
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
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
      {groups.length > 1 && (
        <nav aria-label="Sections of the run" class="run-index">
          {groups.map((g) => (
            <a href={`#${g.phase}`}>
              {g.title} <span class="num muted">{g.list.length}</span>
            </a>
          ))}
        </nav>
      )}
      {groups.map((g) => {
        const t0 = g.list[0].timeMs;
        const list = (
          <ol class="timeline" style={{ marginTop: 16 }}>
            {g.list.map((e) => {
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
                    {key && e.step && (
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
            })}
          </ol>
        );
        if (groups.length === 1) return <section style={{ marginTop: 40 }}>{list}</section>;
        return (
          <details
            class="run-phase"
            id={g.phase}
            open={open.has(g.phase)}
            onToggle={(ev) => toggle(g.phase, (ev.currentTarget as HTMLDetailsElement).open)}
          >
            <summary>
              <h2 class="h3">
                {g.title} <span class="num muted small">{g.list.length} tx</span>
              </h2>
            </summary>
            <p class="small muted" style={{ marginTop: 4 }}>
              {g.lead} {g.list.length} transaction{g.list.length === 1 ? "" : "s"}.
            </p>
            {list}
          </details>
        );
      })}
    </>
  );
}

import { api } from "../contract/api";
import { ACTOR_LABEL, type RunEntry } from "../contract/run";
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
          One borrower, start to finish, on a shortened copy of Rillo: 10-minute loans instead of 14 days.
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
  if (entries.length === 0) {
    return (
      <>
        <Notice title="Not recorded on this contract yet.">
          <p>Each step appears here with its transaction as soon as the run is sent.</p>
        </Notice>
        <ol class="timeline" style={{ marginTop: 32 }}>
          {STEPS.map((s) => (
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
  const t0 = entries[0].timeMs;
  const last = entries[entries.length - 1].timeMs;
  const mock = api().mock;
  return (
    <>
      <p class="label">
        {mock ? `${entries.length} steps` : `${entries.length} transactions`} over {duration((last - t0) / 1000)}, from {when(t0)}
      </p>
      <ol class="timeline" style={{ marginTop: 16 }}>
        {entries.map((e) => {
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
    </>
  );
}

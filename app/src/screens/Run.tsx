import { api } from "../contract/api";
import { STEPS, ACTOR_LABEL, type RunEntry } from "../contract/run";
import { Loading, ReadError, TxLink, MockTag, Notice, Addr } from "../components/ui";
import { useAsync } from "../lib/hooks";
import { duration, when } from "../lib/format";

export function Run() {
  const a = api();
  const r = useAsync(() => a.run(), []);
  return (
    <>
      <section class="section">
        <h1>
          The recorded run{a.mock && <MockTag />}
        </h1>
        <p class="lede">
          One borrower's whole life on Rillo, step by step: borrowing, moving up, paying late, an agent borrowing, a default and the
          recovery. {a.mock ? "These are sample steps; once the run is sent to testnet, each one links to its transaction on ME's explorer. " : "Every step is a transaction on ME Hub testnet. "}
          The run uses a shortened copy of the contract with 10-minute loans so it fits in about 25 minutes. Rillo's real terms are 14 days
          to repay and 7 days of grace.
        </p>
        <p class="small muted">
          Contract <Addr value={a.contract} />
        </p>
      </section>

      {r.state === "loading" && (
        <section class="section">
          <Loading what="the recorded run" />
        </section>
      )}
      {r.state === "error" && (
        <section class="section">
          <ReadError error={r.error} retry={r.reload} what="the recorded run" />
        </section>
      )}
      {r.state === "ok" && <Timeline entries={r.data} />}
    </>
  );
}

function Timeline({ entries }: { entries: RunEntry[] }) {
  const mock = api().mock;
  if (entries.length === 0) {
    return (
      <section class="section">
        <Notice title="Not recorded yet.">
          <p>
            No demo transactions on this contract so far. Each step below appears here, with a link to ME's explorer, as soon as the run is sent.
          </p>
        </Notice>
        <ol class="steps" style={{ marginTop: 16 }}>
          {STEPS.map((s) => (
            <li>
              <strong>{s.title}.</strong> <span class="muted">{s.why}</span>
            </li>
          ))}
        </ol>
      </section>
    );
  }
  const t0 = entries[0].timeMs;
  const last = entries[entries.length - 1].timeMs;
  return (
    <section class="section" aria-labelledby="h-steps">
      <div class="head">
        <h2 id="h-steps">{mock ? `${entries.length} sample steps` : `${entries.length} transactions`}</h2>
        <span class="small muted">over {duration((last - t0) / 1000)}</span>
      </div>
      <ol class="timeline">
        {entries.map((e, i) => {
          const refused = !e.ok;
          return (
            <li>
              <span class={`dot ${refused ? "refused" : ""}`} aria-hidden="true">
                {i + 1}
              </span>
              <div>
                <p>
                  <strong>{e.step?.title ?? e.memo}</strong>
                </p>
                <p class={refused ? "bad" : ""}>{e.detail}</p>
                {e.step && <p class="small muted">{e.step.why}</p>}
                <p class="meta">
                  {e.step ? ACTOR_LABEL[e.step.actor] : "Unknown"} · {when(e.timeMs)} · +{duration((e.timeMs - t0) / 1000)} ·{" "}
                  {refused && e.step?.refused ? (mock ? "refused, as intended · " : "refused on chain, as intended · ") : refused ? "failed · " : ""}
                  <TxLink hash={e.hash} mock={e.mock}>
                    View transaction
                  </TxLink>
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { friendly } from "../lib/lcd";
import { accountLink, txLink } from "../config";
import { shortAddr } from "../lib/format";
import { ICopy, IExternal } from "./icons";

export function Notice(p: { tone?: "good" | "warn" | "bad"; title?: string; children: ComponentChildren; live?: boolean }) {
  return (
    <div class={`notice ${p.tone ? `is-${p.tone}` : ""}`} role={p.live ? "status" : undefined} aria-live={p.live ? "polite" : undefined}>
      {p.title && <strong>{p.title}</strong>}
      {p.children}
    </div>
  );
}

/** A read failed: say what happened and what to do. */
export function ReadError({ error, retry, what }: { error: Error; retry?: () => void; what: string }) {
  const f = friendly(error);
  const ours = f.kind === "config";
  return (
    <Notice tone="bad" title={`Couldn't load ${what}.`}>
      <p>{f.what}</p>
      {ours ? (
        <p>
          <a class="link" href="?mock=1">
            Look around with sample data instead
          </a>
        </p>
      ) : (
        f.fix && <p>{f.fix}</p>
      )}
      <details class="small muted" style={{ marginTop: 6 }}>
        <summary class="hit">Details</summary>
        {ours && <p style={{ marginTop: 4 }}>{f.fix}</p>}
        <p class="mono" style={{ marginTop: 4 }}>
          {error.message}
        </p>
      </details>
      {retry && (
        <p>
          <button class="linkbtn" onClick={retry}>
            Try again
          </button>
        </p>
      )}
    </Notice>
  );
}

export function Skeleton({ w = "100%", h = 20 }: { w?: string | number; h?: number }) {
  return <span class="skeleton" style={{ width: w, height: h }} aria-hidden="true" />;
}

export function Loading({ what }: { what: string }) {
  return (
    <div role="status" aria-live="polite">
      <span class="sr-only">Loading {what} from the chain…</span>
      <Skeleton h={28} w="60%" />
      <div style={{ height: 10 }} />
      <Skeleton h={16} />
      <div style={{ height: 8 }} />
      <Skeleton h={16} w="80%" />
    </div>
  );
}

export function Addr({ value, link = true, head = 8, tail = 6 }: { value: string; link?: boolean; head?: number; tail?: number }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the full address is still in the title */
    }
  };
  return (
    <span class="addr" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      {link ? (
        <a class="mono" href={accountLink(value)} target="_blank" rel="noopener" title={value}>
          {shortAddr(value, head, tail)}
          <span class="sr-only"> (opens ME's testnet explorer)</span>
        </a>
      ) : (
        <span class="mono" title={value}>
          {shortAddr(value, head, tail)}
        </span>
      )}
      <button class="linkbtn" onClick={copy} aria-label={copied ? "Copied" : `Copy address ${value}`} style={{ minWidth: 44, minHeight: 44, display: "inline-grid", placeItems: "center", textDecoration: "none" }}>
        <span style={{ width: 18, height: 18, display: "inline-block" }}>
          <ICopy />
        </span>
      </button>
      <span class="sr-only" role="status">
        {copied ? "Address copied" : ""}
      </span>
    </span>
  );
}

export function TxLink({ hash, mock, children }: { hash: string; mock?: boolean; children?: ComponentChildren }) {
  if (mock) return <span class="muted small">mock, no transaction</span>;
  return (
    <a href={txLink(hash)} target="_blank" rel="noopener" class="small" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      {children ?? <span class="mono">{hash.slice(0, 10)}…</span>}
      <span style={{ width: 14, height: 14, display: "inline-block" }}>
        <IExternal />
      </span>
      <span class="sr-only"> (opens ME's testnet explorer)</span>
    </a>
  );
}

export function MockTag() {
  return <span class="tag">Sample</span>;
}

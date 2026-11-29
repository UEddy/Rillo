import type { ComponentChildren } from "preact";

/**
 * An agent line as the contract keeps it (state.rs AgentLine): the person's ME ID,
 * a cap they set, and the agent's address. The agent receives what it borrows;
 * the debt is recorded on the person's ME ID and counts against their limit.
 */
export function AgentLine(_: { cap?: string | null }) {
  return (
    <div class="card agentline">
      <svg viewBox="0 0 560 170" class="flow" role="img" aria-label="Your ME ID opens a line with a cap; the agent borrows within it; the debt comes back to your ME ID.">
        <defs>
          <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" class="arrhead" />
          </marker>
        </defs>
        {/* you */}
        <circle cx="60" cy="74" r="26" class="you" />
        <text x="60" y="26" class="node">Your ME ID</text>
        {/* the line, with its cap */}
        <line x1="96" y1="74" x2="452" y2="74" class="rail" marker-end="url(#arr)" />
        <rect x="200" y="56" width="136" height="36" rx="18" class="cap" />
        <text x="268" y="79" class="captext">Your cap</text>
        {/* agent */}
        <rect x="462" y="48" width="52" height="52" rx="8" class="agent" />
        <text x="488" y="26" class="node">Agent</text>
        {/* the debt comes back */}
        <path d="M488 104 C 488 164, 60 164, 60 108" class="back" marker-end="url(#arr)" />
      </svg>
      <div class="figs" style={{ "--n": 3, marginTop: 8 } as never}>
        <Fig label="Gets the money">The agent</Fig>
        <Fig label="Owes it">You</Fig>
        <Fig label="Can close it">You, any time</Fig>
      </div>
    </div>
  );
}

function Fig({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <div>
      <span class="label">{label}</span>
      <b style={{ fontSize: 18 }}>{children}</b>
    </div>
  );
}

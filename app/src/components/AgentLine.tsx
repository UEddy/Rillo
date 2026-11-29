/**
 * An agent line as the contract keeps it (state.rs AgentLine): the person's ME ID,
 * a cap they set, and the agent's address. The agent receives what it borrows;
 * the debt is recorded on the person's ME ID and counts against their limit
 * (so the cap can never exceed it). No amounts are drawn: the cap is the person's.
 */
export function AgentLine() {
  return (
    <svg viewBox="0 0 640 520" class="flow" role="img" aria-label="Your ME ID gives an agent a line with a cap, inside your own limit. The agent borrows within the cap and receives the money; the debt comes back to your ME ID. You can close the line at any time.">
      <defs>
        <radialGradient id="ag-sphere" cx="0.36" cy="0.32" r="0.75">
          <stop offset="0" stop-color="#FFF1C2" />
          <stop offset="0.35" stop-color="#FFC21A" />
          <stop offset="1" stop-color="#B07A00" />
        </radialGradient>
        <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" class="arrhead" />
        </marker>
      </defs>
      {/* you */}
      <circle cx="96" cy="190" r="56" fill="url(#ag-sphere)" />
      <text x="96" y="290" class="node">You</text>
      <text x="96" y="316" class="sub">your ME ID</text>
      {/* the line: a cap gauge on the arrow, with its control */}
      <line x1="166" y1="190" x2="460" y2="190" class="rail" marker-end="url(#arr)" />
      <g class="gauge">
        <text x="166" y="132" class="sub" text-anchor="start">your cap, within your limit</text>
        <rect x="166" y="148" width="286" height="20" rx="10" class="g-bg" />
        <rect x="166" y="148" width="168" height="20" rx="10" class="g-used" />
      </g>
      <g class="closebtn">
        <rect x="166" y="214" width="150" height="40" rx="20" />
        <text x="241" y="240">Close any time</text>
      </g>
      {/* agent */}
      <rect x="478" y="136" width="108" height="108" rx="20" class="agent" />
      <path d="M510 180h44M510 200h28" class="agent-lines" />
      <text x="532" y="290" class="node">Agent</text>
      <text x="532" y="316" class="sub">gets the money</text>
      {/* the debt comes back to you, labelled on the arc itself */}
      <path d="M532 340 C 532 470, 96 470, 96 340" class="back" marker-end="url(#arr)" />
      <rect x="194" y="418" width="244" height="40" rx="20" class="arclabel" />
      <text x="316" y="444" class="sub strong">you owe what it borrows</text>
    </svg>
  );
}

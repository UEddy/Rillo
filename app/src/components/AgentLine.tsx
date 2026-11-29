import { Step, Person, Light, standOn } from "./motifs";

/**
 * An agent line as the contract keeps it (state.rs AgentLine): the person's ME ID,
 * a cap they set, and the agent's address. Drawn from the motifs: the person on
 * their step (its height is their limit), the agent as a smaller ink figure on a
 * lower step (its height is the cap, always inside the limit), and the yellow tie
 * between them that ends at the cap. The agent has no ring: the debt it takes on
 * is recorded on the person's ME ID. No amounts: the cap is the person's to set.
 */
const BASE = 470;
const YOU = { x: 60, w: 170, h: 300 };
const AG = { x: 430, w: 120, h: 150 };

export function AgentLine() {
  const y = standOn(YOU.x, BASE, YOU.w, YOU.h);
  const a = standOn(AG.x, BASE, AG.w, AG.h);
  const yc = y.y - 21; // the person's centre
  const ac = a.y - 14; // the agent's centre
  const capX = a.x - 36;
  return (
    <svg
      viewBox="0 0 640 520"
      class="agentline motif on-paper"
      role="img"
      aria-label="You stand on your step, whose height is your limit. Your agent stands on a lower step, whose height is the cap you set inside that limit. A yellow line ties the agent to you and ends at the cap. The debt the agent takes on is recorded on your ME ID."
    >
      <Light id="agent-light" cx={y.x} cy={BASE - YOU.h - 20} rx={200} ry={150} />
      <Step x={YOU.x} base={BASE} w={YOU.w} h={YOU.h} tone="lit" />
      <text class="a-in" x={YOU.x + YOU.w / 2} y={BASE - YOU.h + 46}>
        your limit
      </text>
      <Step x={AG.x} base={BASE} w={AG.w} h={AG.h} />
      <text class="a-in on-ink" x={AG.x + AG.w / 2} y={BASE - AG.h + 44}>
        its cap
      </text>

      {/* the tie: yellow, from you to the agent, stopped by the cap */}
      <path class="tie-edge" d={`M${y.x + 34} ${yc} C ${y.x + 170} ${yc}, ${capX - 120} ${ac}, ${capX} ${ac}`} />
      <path class="tie" d={`M${y.x + 34} ${yc} C ${y.x + 170} ${yc}, ${capX - 120} ${ac}, ${capX} ${ac}`} />
      <rect class="cap" x={capX - 4} y={ac - 20} width="10" height="40" rx="2" />

      <Person x={y.x} y={y.y} ring />
      <Person x={a.x} y={a.y} r={12} ring={false} agent />

      <text class="a-name" x={y.x} y={yc - 52}>
        You
      </text>
      <text class="a-name start" x={a.x + 24} y={ac + 2}>
        Agent
      </text>
      <text class="a-note" x={380} y={128}>
        its debt is on your ME ID
      </text>
    </svg>
  );
}

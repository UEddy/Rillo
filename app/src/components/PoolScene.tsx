import { useEffect, useRef, useState } from "preact/hooks";
import { TERMS } from "../contract/terms";

/**
 * The landing page's scroll scene: a loan that isn't repaid flows into the pool,
 * fills the first-loss layer, and stops at the line where senior begins. Scrolling
 * drives it (one passive listener, one CSS variable, transforms only). The words
 * describe the mechanism in the contract's own terms (pool.rs apply_loss: junior
 * absorbs first), with no invented amounts. Reduced motion shows the end state.
 */
export function PoolScene() {
  const ref = useRef<HTMLElement>(null);
  const [p, setP] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const read = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      // 0 as the scene's top reaches 70% of the screen, 1 as its middle reaches the top third
      const start = window.innerHeight * 0.7;
      const end = window.innerHeight * 0.33 - r.height / 2;
      const k = (start - r.top) / (start - end);
      const v = Math.min(1, Math.max(0, k));
      el.style.setProperty("--flow", v.toFixed(3));
      const q = Math.round(v * 20) / 20;
      setP((old) => (old === q ? old : q));
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    read();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on, { passive: true });
    return () => {
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  const filled = Math.round(Math.min(1, Math.max(0, (p - 0.25) / 0.65)) * 100);
  return (
    <section class="band pool-scene" ref={ref} aria-labelledby="h-pool" style={{ "--flow": "1" } as never}>
      <div class="wrap scene-grid">
        <div class="scene-copy">
          <h2 id="h-pool">When a Rillo loan isn't repaid, first-loss pays.</h2>
          <p class="lead">
            Lenders pick a layer. First-loss covers defaults first, up to everything in it, and earns {TERMS.firstLossWeight} times senior's share
            of fees for that. Senior loses nothing until first-loss is empty.
          </p>
          <p class="scene-state" aria-live="off">
            {filled < 100 ? (
              <>
                First-loss has covered <b class="num">{filled}%</b> of its layer. Senior: untouched.
              </>
            ) : (
              <>
                <b>First-loss covered the whole default.</b> Senior lost nothing.
              </>
            )}
          </p>
          <p class="small muted">New loans stop when first-loss falls below {TERMS.minFirstLossPct}% of the pool.</p>
        </div>
        <div class="scene-visual">
          <svg viewBox="0 0 600 480" class="vessel3" role="img" aria-label="An unpaid loan flows into the first-loss layer and fills it; it stops at the line where the senior layer begins, and senior stays untouched.">
            <defs>
              <clipPath id="fl-clip">
                <rect x="150" y="221" width="250" height="198" />
              </clipPath>
              <marker id="pool-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto">
                <path d="M0 0L10 5L0 10z" class="arrhead" />
              </marker>
            </defs>
            <g transform="translate(0 20)">
            {/* the pool: senior above, first-loss below */}
            <rect x="150" y="20" width="250" height="400" rx="6" class="pool" />
            <rect x="151" y="21" width="248" height="199" class="senior" />
            <rect x="151" y="221" width="248" height="198" class="firstloss" />
            {/* the loss filling first-loss from the bottom */}
            <g clip-path="url(#fl-clip)">
              <rect x="150" y="221" width="250" height="198" class="loss" />
            </g>
            {/* the unpaid loan, beside first-loss, flowing straight into it */}
            <g class="loan">
              <rect x="0" y="286" width="112" height="68" rx="10" class="loanbox" />
              <text x="56" y="315" class="t-loan">Unpaid</text>
              <text x="56" y="339" class="t-loan2">loan</text>
            </g>
            <path d="M112 320 H 196" class="flowline" pathLength="1" marker-end="url(#pool-arr)" />
            <text x="275" y="330" class="t-done">First-loss covered</text>
            <text x="275" y="352" class="t-done">the whole default</text>
            {/* the line the loss stops at: where senior begins */}
            <line x1="150" y1="220" x2="400" y2="220" class="stopline" />
            {/* the layers, named outside the box so the fill never hides them */}
            <text x="424" y="112" class="t-layer" text-anchor="start">Senior</text>
            <text x="424" y="140" class="t-sub" text-anchor="start">untouched</text>
            <text x="424" y="312" class="t-layer" text-anchor="start">First-loss</text>
            <text x="424" y="340" class="t-sub" text-anchor="start">pays first</text>
            <g class="stoptag">
              <rect x="416" y="200" width="150" height="40" rx="20" />
              <text x="491" y="226">Stops here</text>
            </g>
            </g>
          </svg>
        </div>
      </div>
    </section>
  );
}

import { useEffect, useRef, useState } from "preact/hooks";
import { TERMS } from "../contract/terms";
import { LossSteps } from "./LossSteps";

/**
 * The landing page's scroll scene: a loan that isn't repaid drops onto the pool's
 * bottom step, first-loss, which absorbs it; it stops at the step up to senior. Scrolling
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
      // 0 as the scene's top reaches 90% of the screen, 1 as it reaches 15%: the whole
      // fall plays while the heading and the drawing are both on screen
      const start = window.innerHeight * 0.9;
      const end = window.innerHeight * 0.15;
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
  const filled = Math.round(Math.min(1, Math.max(0, (p - 0.35) / 0.55)) * 100);
  return (
    <section class="band pool-scene after" ref={ref} aria-labelledby="h-pool" style={{ "--flow": "1" } as never}>
      <div class="wrap scene-grid">
        <div class="scene-copy">
          <h2 id="h-pool">Behind every credit line, first-loss takes the fall.</h2>
          <p class="lead">
            Lenders pick a layer. First-loss covers defaults first, up to everything in it, and earns {TERMS.firstLossWeight} times senior's share
            of fees for that. Senior loses nothing until first-loss is empty.
          </p>
          <p class="scene-state" aria-live="off">
            {filled < 100 ? (
              <>
                First-loss has absorbed <b class="num">{filled}%</b> of the default. Senior: untouched.
              </>
            ) : (
              <>
                <b>First-loss absorbed the whole default.</b> Senior lost nothing.
              </>
            )}
          </p>
          <p class="small">New loans stop when first-loss falls below {TERMS.minFirstLossPct}% of the pool.</p>
          <p class="small">No single key controls Rillo: pausing loans, changing the rules or upgrading the contract takes 2 of 3 signers.</p>
        </div>
        <div class="scene-visual">
          <LossSteps label="The pool as two steps: senior above, first-loss below. An unpaid loan drops onto first-loss, which absorbs it; the loss stops at the step up to senior, and senior is untouched." />
        </div>
      </div>
    </section>
  );
}

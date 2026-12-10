// The demo lifecycle, step for step. demo/run.mjs writes `rillo demo: <id>` in
// each transaction's memo, so the app can rebuild the recorded run straight
// from the chain. Keep these ids in sync with STEPS in demo/run.mjs.

export type Actor = "lender" | "borrower" | "agent" | "keeper" | "underwriter" | "signer" | "second";

export interface StepDef {
  id: string;
  actor: Actor;
  title: string;
  /** What it proves, in one sentence. */
  why: string;
  /** Expected to be refused by the contract (recorded as a failed tx on purpose). */
  refused?: boolean;
}

export const STEPS: StepDef[] = [
  { id: "ms_pause_propose", actor: "signer", title: "Admin signer 1 proposes pausing new loans", why: "Rillo's admin is a 2-of-3 multisig: an admin action starts as a proposal, and the proposer's vote is one of two." },
  { id: "ms_pause_vote", actor: "signer", title: "Admin signer 2 votes yes", why: "Two of three signers agree, so the proposal passes." },
  { id: "ms_pause_execute", actor: "signer", title: "The proposal runs: Rillo pauses", why: "Only the multisig can pause, and only after two signers agree." },
  { id: "refused_paused", actor: "borrower", title: "A loan is asked for while paused", why: "Refused: pause stops new loans. Repaying and withdrawing keep working.", refused: true },
  { id: "ms_unpause_propose", actor: "signer", title: "Admin signer 1 proposes unpausing", why: "One vote of the two needed." },
  { id: "refused_single_signer", actor: "signer", title: "Signer 1 tries to run its own proposal alone", why: "Refused: one signer can't act alone.", refused: true },
  { id: "ms_unpause_vote", actor: "signer", title: "Admin signer 2 votes yes", why: "Now two of three have agreed." },
  { id: "ms_unpause_execute", actor: "signer", title: "The proposal runs: Rillo unpauses", why: "New loans are open again." },
  { id: "deposit_senior", actor: "lender", title: "Lender funds the senior layer", why: "Senior capital is protected by the first-loss layer below it." },
  { id: "deposit_first_loss", actor: "lender", title: "Lender funds the first-loss layer", why: "First-loss takes defaults first, so it earns 3 times the fee share per MEC." },
  { id: "borrow_on_time", actor: "borrower", title: "Borrower takes a first loan at tier 0", why: "Anyone with an advanced ME ID starts here. Half the limit is the smallest loan that can earn a promotion." },
  { id: "repay_on_time", actor: "borrower", title: "Repays on time and moves up a tier", why: "The loan was held long enough and used enough of the limit, so the tier went up." },
  { id: "borrow_late", actor: "borrower", title: "Borrows again (this one will be late)", why: "Shows what lateness costs." },
  { id: "open_agent_line", actor: "borrower", title: "Offers an AI agent a capped credit line", why: "The agent can borrow up to the cap, and the debt stays on the human's ME ID. The line waits for the agent to accept." },
  { id: "accept_agent_line", actor: "agent", title: "The agent accepts the line through the Rillo MCP server", why: "A line goes live only when its agent accepts it with its own key, so nobody can claim someone else's agent. In this run a scripted MCP client stands in for the AI agent; the calls go over the MCP protocol." },
  { id: "agent_borrow", actor: "agent", title: "The agent borrows through the Rillo MCP server", why: "The money goes to the agent; the obligation stays with the person who vouched for it." },
  { id: "underwriter_lower", actor: "underwriter", title: "The underwriting agent lowers the cap", why: "Three loans in one term trip a hard rule. The agent can only lower a cap, and it writes its reason on chain." },
  { id: "fund_vault", actor: "borrower", title: "Borrower tops up the repayment vault", why: "Prefunding lets a keeper repay on time automatically." },
  { id: "auto_repay", actor: "keeper", title: "The keeper repays the agent's loan from the vault", why: "Automatic repayment is only allowed in the window just before the due time." },
  { id: "borrow_default", actor: "borrower", title: "Borrows a loan that won't be repaid", why: "Sets up the default." },
  { id: "repay_late", actor: "borrower", title: "Repays the late loan inside the grace period", why: "Late, but not a default: the tier drops by one and the score takes a mark." },
  { id: "mark_default", actor: "keeper", title: "The keeper marks the unpaid loan as defaulted", why: "First-loss absorbs the loss, senior is untouched, and the ME ID is frozen." },
  { id: "refused_frozen", actor: "borrower", title: "The frozen ME ID asks for more credit", why: "The contract refuses it: the freeze follows the person, not the wallet.", refused: true },
  { id: "refused_second_wallet", actor: "second", title: "A second wallet with the same ME ID tries", why: "Refused too: a new wallet doesn't escape a default.", refused: true },
  { id: "recover", actor: "borrower", title: "Borrower repays the defaulted debt", why: "First-loss is refilled and the ME ID unfreezes. The default stays on the record." },
  { id: "revoke_agent_line", actor: "borrower", title: "Borrower closes the agent's line", why: "People stay in control of what their agents can do." },
  // demo/commitment.mjs, after the run: ME's second capability, a locked fixed deposit
  { id: "fixed_deposit", actor: "borrower", title: "Borrower locks MEC in an ME fixed deposit", why: "ME Hub's own savings product: the money stays locked until the term ends." },
  { id: "refused_foreign_deposit", actor: "borrower", title: "Borrower names someone else's fixed deposit", why: "Refused: ME's query looks a deposit up by id alone, so Rillo checks the owner itself.", refused: true },
  { id: "verify_commitment", actor: "borrower", title: "Borrower proves their own fixed deposit", why: "Rillo reads the deposit from ME Hub and adds the commitment bonus, once per ME ID." },
];

export const stepById = new Map(STEPS.map((s) => [s.id, s]));

export const ACTOR_LABEL: Record<Actor, string> = {
  lender: "Lender",
  borrower: "Borrower",
  agent: "Agent",
  keeper: "Keeper",
  underwriter: "Underwriter",
  signer: "Admin signer",
  second: "Second wallet",
};

export interface RunEntry {
  step: StepDef | null;
  memo: string;
  hash: string;
  /** Who signed it. */
  signer: string;
  timeMs: number;
  height: number;
  ok: boolean;
  /** The contract's attributes that matter for this step, already in plain words. */
  detail: string;
  /** The underwriting agent's reason, word for word from the chain (set_cap steps only). */
  reason?: string;
  /** Mock entries have no real transaction behind them. */
  mock?: boolean;
}

export const memoStepId = (memo: string): string | null => {
  const m = memo.match(/^rillo demo: ([a-z_]+)$/);
  return m ? m[1] : null;
};

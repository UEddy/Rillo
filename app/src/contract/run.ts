// The demo lifecycle, step for step. demo/run.mjs writes `rillo demo: <id>` in
// each transaction's memo, so the app can rebuild the recorded run straight
// from the chain. Keep these ids in sync with STEPS in demo/run.mjs.

export type Actor = "lender" | "borrower" | "agent" | "keeper" | "underwriter" | "signer" | "second" | "deployer" | "shop" | "outsider" | "sub" | "newcomer" | "climber";

/** Which record a step belongs to; the Run screen shows each as its own section. */
export type Phase = "deploy" | "run" | "app" | "migrate" | "commitment" | "agents" | "growth" | "paylater" | "link" | "overdue" | "aftergrace" | "vault" | "renew" | "climb";

export interface StepDef {
  id: string;
  actor: Actor;
  title: string;
  /** What it proves, in one sentence. */
  why: string;
  /** Expected to be refused by the contract (recorded as a failed tx on purpose). */
  refused?: boolean;
  /** Default "run": demo/run.mjs's lifecycle. */
  phase?: Phase;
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
  // deploy/deploy.mjs: the deployer hands both admin powers to the multisig
  { id: "deploy_propose_admin", phase: "deploy", actor: "deployer", title: "Deployer proposes the multisig as Rillo's admin", why: "The deployer starts as admin only until the multisig accepts." },
  { id: "deploy_ms_propose", phase: "deploy", actor: "signer", title: "Signer 1 proposes, in the multisig, to accept", why: "Accepting is itself a multisig proposal." },
  { id: "deploy_ms_vote", phase: "deploy", actor: "signer", title: "Signer 2 votes yes", why: "Two of three agree." },
  { id: "deploy_ms_execute", phase: "deploy", actor: "signer", title: "The multisig accepts: it is Rillo's admin", why: "From here no single key can change the rules." },
  // the web app, signed with ME's Meta Earth Wallet (demo/runs/wallet-e2e.md)
  { id: "app_borrow", phase: "app", actor: "borrower", title: "Borrower borrows in the web app, signed in Meta Earth Wallet", why: "ME's own wallet signs the contract call." },
  { id: "app_repay", phase: "app", actor: "borrower", title: "Borrower repays in the web app, signed in Meta Earth Wallet", why: "ME's own wallet signs the contract call." },
  { id: "app_deposit", phase: "app", actor: "lender", title: "Lender deposits in the web app", why: "ME's own wallet signs the contract call." },
  { id: "app_withdraw", phase: "app", actor: "lender", title: "Lender withdraws in the web app", why: "ME's own wallet signs the contract call." },
  { id: "app_fund_vault", phase: "app", actor: "borrower", title: "Borrower tops up the repayment vault in the web app", why: "ME's own wallet signs the contract call." },
  // deploy/migrate.mjs, twice with the same memos: 0.3.1 (med v2.0.20 changed a query), 0.4.0 (linked wallets)
  { id: "migrate_propose", phase: "migrate", actor: "signer", title: "Signer 1 proposes the upgrade", why: "The new code is already uploaded; nothing changes until two of three signers agree." },
  { id: "migrate_vote", phase: "migrate", actor: "signer", title: "Signer 2 votes yes", why: "Two of three agree." },
  { id: "migrate_execute", phase: "migrate", actor: "signer", title: "The multisig runs the migrate", why: "Same address and state, new code; the deployer took no part." },
  // demo/commitment.mjs, after the run: ME's second capability, a locked fixed deposit
  { id: "fixed_deposit", phase: "commitment", actor: "borrower", title: "Borrower locks MEC in an ME fixed deposit", why: "ME Hub's own savings product: the money stays locked until the term ends." },
  { id: "refused_foreign_deposit", phase: "commitment", actor: "borrower", title: "Borrower names someone else's fixed deposit", why: "Refused: ME's query looks a deposit up by id alone, so Rillo checks the owner itself.", refused: true },
  { id: "verify_commitment", phase: "commitment", actor: "borrower", title: "Borrower proves their own fixed deposit", why: "Rillo reads the deposit from ME Hub and adds the commitment bonus. On 0.3.1 it stayed for good; since 0.4.6 it counts only while the deposit is locked (the renewal section below)." },
  // demo/growth.mjs, memos "rillo growth: <step>"
  { id: "growth_fund_lender", phase: "growth", actor: "deployer", title: "The deployer funds the lender", why: "" },
  { id: "growth_deposit_first_loss", phase: "growth", actor: "lender", title: "Lender adds to first-loss", why: "First-loss goes in first: a senior deposit that would leave it under its minimum share is refused." },
  { id: "growth_deposit_senior", phase: "growth", actor: "lender", title: "Lender adds to senior", why: "" },
  { id: "growth_grant_gas", phase: "growth", actor: "deployer", title: "Rillo's sponsor grants the borrower gas", why: "An x/feegrant allowance: contract calls only, a spend limit, an expiry. ME Hub charges the gas to the sponsor." },
  { id: "growth_borrow", phase: "growth", actor: "borrower", title: "Borrows half the limit, paying no gas", why: "" },
  { id: "growth_repay", phase: "growth", actor: "borrower", title: "Repays on time and moves up to tier 2", why: "Half the limit, older than the minimum age, past the cooldown: every promotion rule holds." },
  // demo/paylater.mjs, memos "rillo paylater: <step>": another app deciding with a Rillo record
  { id: "paylater_upload", phase: "paylater", actor: "shop", title: "A sample shop uploads its pay-later contract", why: "Its own code (contracts/rillo-paylater), not Rillo's. It holds no Rillo power: it only reads." },
  { id: "paylater_instantiate", phase: "paylater", actor: "shop", title: "The shop opens, pointed at Rillo", why: "It asks Rillo for its config first and refuses to start against anything else." },
  { id: "paylater_fund", phase: "paylater", actor: "shop", title: "The shop funds its float", why: "The shop fronts the seller from its own money, not from Rillo's pool." },
  { id: "paylater_refused_over_limit", phase: "paylater", actor: "borrower", title: "The buyer asks for more than the shop fronts", why: "At most half of the credit Rillo has free for the ME ID, and never over the shop's own cap.", refused: true },
  { id: "paylater_refused_no_me_id", phase: "paylater", actor: "outsider", title: "An address with no ME ID asks", why: "No ME ID, no Rillo record, no pay later.", refused: true },
  { id: "paylater_checkout", phase: "paylater", actor: "borrower", title: "The buyer checks out, pay later", why: "One Rillo query decided it. The seller is paid at once; the buyer owes the shop." },
  { id: "paylater_refused_open_order", phase: "paylater", actor: "borrower", title: "The buyer asks for a second order", why: "One open order per ME ID, whichever of its addresses asks.", refused: true },
  { id: "paylater_refused_overdue", phase: "paylater", actor: "borrower", title: "Past the term, the buyer asks again", why: "The unpaid order is overdue, so the ME ID waits until it is paid.", refused: true },
  { id: "paylater_pay", phase: "paylater", actor: "borrower", title: "The buyer pays the order back", why: "The ME ID is free to buy again. The buyer's Rillo record never changed: the shop only reads it." },
  // demo/link.mjs, memos "rillo link: <step>": an ME ID's EVM sub-account shares its record (0.4.0)
  { id: "link_sub_account", phase: "link", actor: "borrower", title: "The borrower binds their EVM address as ME sub-account", why: "ME's own x/kyc message: one EVM wallet per ME ID, made from the same key." },
  { id: "link_gas", phase: "link", actor: "deployer", title: "The deployer sends the EVM wallet gas money", why: "" },
  { id: "link_borrow_unlinked", phase: "link", actor: "sub", title: "Before linking, the EVM wallet tries to borrow", why: "ME's Did query doesn't resolve a sub-account, so to Rillo it is a stranger.", refused: true },
  { id: "link_link_stranger", phase: "link", actor: "outsider", title: "A wallet ME doesn't list tries to link", why: "Rillo asks ME which wallet is this ME ID's sub-account; only that one may link.", refused: true },
  { id: "link_link", phase: "link", actor: "sub", title: "The EVM wallet links itself", why: "Signed as eth_secp256k1. Rillo checks ME's answer now and on every later use." },
  { id: "link_borrow", phase: "link", actor: "sub", title: "The EVM wallet borrows on the same record", why: "The loan is on the ME ID, not the wallet: one person, one limit." },
  { id: "link_checkout", phase: "link", actor: "sub", title: "The EVM wallet checks out at the pay-later shop", why: "The shop's code predates linking and is unchanged: it asks Rillo, and Rillo knows the wallet now." },
  { id: "link_checkout_main", phase: "link", actor: "borrower", title: "The main wallet asks the shop for a second order", why: "Same ME ID, so the same one open order.", refused: true },
  { id: "link_pay", phase: "link", actor: "sub", title: "The EVM wallet pays the order back", why: "" },
  { id: "link_repay", phase: "link", actor: "sub", title: "The EVM wallet repays the loan", why: "On time, and on the ME ID's one record." },
  // demo/agentline.mjs (0.4.1): the owner's own wallet can't be its agent, even unlinked
  { id: "link_unlink", phase: "link", actor: "sub", title: "The EVM wallet unlinks itself", why: "ME still lists it as the ME ID's sub-account." },
  { id: "link_self_agent", phase: "link", actor: "borrower", title: "The borrower offers their own unlinked EVM wallet an agent line", why: "Refused since 0.4.1: the sub-account ME lists is the same person, linked or not.", refused: true },
  { id: "overdue_fund", phase: "overdue", actor: "deployer", title: "The deployer sends the new borrower gas money", why: "" },
  { id: "overdue_first_borrow", phase: "overdue", actor: "newcomer", title: "A new ME ID borrows half its tier-0 limit", why: "A second person, with a testnet ME ID from ME's faucet page and nothing borrowed before." },
  { id: "overdue_first_repay", phase: "overdue", actor: "newcomer", title: "Repaid on time: tier 1, and the pay-later shop now quotes it", why: "" },
  { id: "overdue_small_borrow", phase: "overdue", actor: "newcomer", title: "A small loan, left unpaid", why: "" },
  { id: "overdue_second_borrow", phase: "overdue", actor: "newcomer", title: "Inside that loan's grace, a second loan of half the limit", why: "Inside grace, borrowing still works." },
  { id: "overdue_refused_borrow", phase: "overdue", actor: "newcomer", title: "Past due and grace, unmarked: another loan is asked for", why: "Nobody has marked the small loan defaulted, yet the ME ID can't borrow; the credit query shows nothing available.", refused: true },
  { id: "overdue_refused_checkout", phase: "overdue", actor: "newcomer", title: "The same buyer checks out at the pay-later shop", why: "The shop reads Rillo's available credit, so it says no too, with no change to the shop.", refused: true },
  { id: "overdue_second_repay", phase: "overdue", actor: "newcomer", title: "The second loan is repaid on time, with no promotion", why: "No tier can be earned while another loan of the ME ID is past grace (promotion: overdue)." },
  { id: "overdue_small_repay", phase: "overdue", actor: "newcomer", title: "The small loan is repaid, late", why: "Late costs a tier and score; credit is available again." },
  { id: "aftergrace_gas", phase: "aftergrace", actor: "deployer", title: "The deployer sends the first borrower gas money", why: "" },
  { id: "aftergrace_late_borrow", phase: "aftergrace", actor: "newcomer", title: "The second ME ID borrows a small loan and leaves it unpaid", why: "" },
  { id: "aftergrace_capped_borrow", phase: "aftergrace", actor: "borrower", title: "Held at tier 1's limit by a score of 300, the first borrower borrows half of it", why: "Its history earned tier 2, but tier 2 and up need a score of 400." },
  { id: "aftergrace_capped_repay", phase: "aftergrace", actor: "borrower", title: "Repaid on time, but no promotion the score can't use", why: "Before 0.4.4 this would have raised it to tier 3 at tier 1's limit (promotion: score)." },
  { id: "aftergrace_refused_vault", phase: "aftergrace", actor: "newcomer", title: "Past due and grace, the vault takes nothing more", why: "Money put in now would let the keeper settle the loan from the vault as merely late.", refused: true },
  { id: "aftergrace_late_repay", phase: "aftergrace", actor: "newcomer", title: "Repaid by the borrower after grace: a default", why: "The same record as if the keeper had marked it first. Nothing is owed, so nothing is frozen." },
  { id: "vault_borrow", phase: "vault", actor: "newcomer", title: "The second ME ID borrows a small loan", why: "" },
  { id: "vault_fund", phase: "vault", actor: "newcomer", title: "Inside grace, it puts everything it owes in its vault", why: "Money in the contract before grace ends counts as paid in grace: late, not a default." },
  { id: "vault_refused_withdraw", phase: "vault", actor: "newcomer", title: "Past grace, the vault money can't come back out", why: "It is the lenders' cover now: the keeper's MarkDefault spends it first.", refused: true },
  { id: "vault_refused_autorepay", phase: "vault", actor: "newcomer", title: "Past grace, AutoRepay leaves the loan alone", why: "Past its own grace a loan is closed by the borrower's own repayment (a default) or by MarkDefault.", refused: true },
  { id: "vault_mark", phase: "vault", actor: "keeper", title: "The keeper marks it: the vault pays first and covers it", why: "Closed late from the vault instead of defaulting, so no default joins the record." },
  { id: "climb_gas", phase: "climb", actor: "deployer", title: "The deployer sends the third ME ID gas money", why: "" },
  { id: "climb_borrow_1", phase: "climb", actor: "climber", title: "A new ME ID, tier 0: it borrows 60% of its limit", why: "A step up needs a loan that used at least half the limit, so small loans can't farm it." },
  { id: "climb_repay_1", phase: "climb", actor: "climber", title: "Repaid on time after the hold: tier 0 to 1", why: "The loan was out at least the hold, and there was no step up before it." },
  { id: "climb_borrow_2", phase: "climb", actor: "climber", title: "Tier 1: it borrows 60% of the new limit", why: "" },
  { id: "climb_repay_2", phase: "climb", actor: "climber", title: "Repaid on time after the cooldown: tier 1 to 2", why: "One step up per cooldown, so a burst of loans can't race to the top." },
  { id: "climb_borrow_3", phase: "climb", actor: "climber", title: "Tier 2: it borrows 60% of the new limit", why: "" },
  { id: "climb_repay_3", phase: "climb", actor: "climber", title: "Repaid on time: tier 2 to 3, the top", why: "Three qualifying loans, no default, a score that allows the top limit." },
  { id: "renew_fund", phase: "renew", actor: "deployer", title: "The deployer sends the first borrower the rest of its deposit money", why: "" },
  { id: "renew_fixed_deposit", phase: "renew", actor: "newcomer", title: "The second ME ID locks MEC in an ME fixed deposit", why: "One day: ME's shortest term in its region." },
  { id: "renew_verify_commitment", phase: "renew", actor: "newcomer", title: "It proves the deposit: a first commitment", why: "The +30 counts until the deposit unlocks. A first commitment also lifts tier 0 to 1, once." },
  { id: "renew_refused_stack", phase: "renew", actor: "newcomer", title: "While it is locked, it tries again", why: "One commitment counts at a time, so two deposits can't stack.", refused: true },
  { id: "renew_fixed_deposit_main", phase: "renew", actor: "borrower", title: "The first borrower, whose old commitment lapsed, locks a new deposit", why: "The 0.4.6 upgrade dated every older commitment as lapsed." },
  { id: "renew_renew", phase: "renew", actor: "borrower", title: "It proves the new deposit: a renewal", why: "The +30 is back while the deposit is locked. The tier stays: the step up came once." },
  { id: "freeze_sub_borrow", phase: "link", actor: "sub", title: "The linked EVM wallet borrows and doesn't pay it back", why: "" },
  { id: "freeze_refused_frozen", phase: "link", actor: "borrower", title: "After the keeper marks it defaulted, the main wallet tries to borrow", why: "The default is on the ME ID, so every wallet of that person is frozen.", refused: true },
  { id: "freeze_refused_frozen_agent", phase: "link", actor: "agent", title: "The ME ID's AI agent tries to borrow on its line", why: "An agent borrows on its owner's record, so it is frozen too.", refused: true },
  { id: "freeze_recover", phase: "link", actor: "sub", title: "The EVM wallet repays the defaulted loan", why: "The pool gets its money back and the freeze lifts; the default stays on the record." },
  { id: "freeze_climb_borrow", phase: "link", actor: "borrower", title: "Climbing back: the main wallet borrows half its limit", why: "Only loans of at least half the limit count towards a promotion." },
  { id: "freeze_climb_repay", phase: "link", actor: "borrower", title: "Climbing back: repaid on time", why: "One tier per qualifying on-time loan, with the cooldown between promotions." },
  { id: "line_offer", phase: "agents", actor: "borrower", title: "The borrower offers the demo agent a line", why: "0.1 MEC, no expiry: it stays open, so anyone can read it with the keyless MCP server." },
  { id: "line_accept", phase: "agents", actor: "agent", title: "The agent accepts with its own key", why: "A line goes live only when its agent accepts." },
  // demo/ai-agent.mjs: a language model decides every MCP call itself (memos "rillo mcp: <tool>", the server's own)
  { id: "ai_borrow", phase: "agents", actor: "agent", title: "An AI model, as the agent, borrows through the MCP server", why: "The model chose this call from the server's tool list; the server checked it like any other." },
  { id: "ai_repay", phase: "agents", actor: "agent", title: "The AI model repays its loan", why: "Asked to pay back what it owed, it listed its loans and repaid each in full." },
  // agents/, started by hand after the run, with memos "rillo underwriter: <action>" / "rillo keeper: <kind>"
  { id: "agents_underwriter", phase: "agents", actor: "underwriter", title: "The underwriting agent reviews the record", why: "Its hard rules decide; its reason is written on chain." },
  { id: "agents_keeper", phase: "agents", actor: "keeper", title: "The keeper acts on a due loan", why: "Not AI: it repays from the vault or marks a default, only when the chain says it may." },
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
  deployer: "Deployer",
  shop: "Shop",
  outsider: "No ME ID",
  sub: "EVM wallet",
  newcomer: "New borrower",
  climber: "Third ME ID",
};

export const PHASES: { phase: Phase; title: string; lead: string; record: string }[] = [
  { phase: "deploy", title: "Deploy and hand-over", lead: "Both admin powers move from the deployer to the 2-of-3 multisig.", record: "DEPLOY.md" },
  { phase: "run", title: "The lifecycle", lead: "One borrower, start to finish, on a shortened copy: 10-minute loans instead of 14 days.", record: "demo/runs" },
  { phase: "climb", title: "A clean record climbs to the top tier", lead: "A third person with a new advanced testnet ME ID and no history. Three loans, each using more than half its limit and repaid on time once the hold had passed: tier 0 to 3, limit 0.2 to 2 MEC. The demo copy's hold and cooldown are 60 seconds; the product's are 7 days each, so the same climb takes at least three weeks there.", record: "demo/runs" },
  { phase: "app", title: "In the web app, with Meta Earth Wallet", lead: "The same borrower, signing in ME's own wallet extension.", record: "demo/runs/wallet-e2e.md" },
  { phase: "migrate", title: "Upgrades, two of three signers each time", lead: "0.3.1 followed ME Hub testnet to med v2.0.20. 0.4.0 added linked wallets; 0.4.1 closed a gap in them; 0.4.2 stops borrowing once a loan is past grace, marked or not; 0.4.3 lets the score cap the tier, and shows a loan past grace to every app reading the record; 0.4.4 makes a promotion need the score, and a repayment after grace a default; 0.4.5 keeps vault money in place once grace is over; 0.4.6 counts a commitment only while its deposit is locked; 0.4.7 tells an address with no ME ID from a lookup that failed. Same address, same state.", record: "SECURITY.md" },
  { phase: "commitment", title: "ME fixed deposit: the commitment bonus", lead: "A locked ME Hub fixed deposit, read by the contract through ME's own query.", record: "demo/runs" },
  { phase: "growth", title: "A bigger pool, tier 2, and gas paid by Rillo", lead: "More money in both layers, then a second promotion, with the borrower's gas paid through an ME Hub fee grant.", record: "demo/runs" },
  { phase: "paylater", title: "Another app on the same record: pay later", lead: "A sample shop's own contract asks Rillo about the buyer before it fronts the money. One query; Rillo's record decides.", record: "demo/runs" },
  { phase: "link", title: "One person, two wallets, one record", lead: "An ME ID's EVM sub-account links itself and borrows on the same record. When it defaulted, the main wallet and the AI agent were refused too until it repaid; then the record climbed back.", record: "demo/runs" },
  { phase: "overdue", title: "A loan past grace stops the ME ID", lead: "A second person, with a new testnet ME ID, lets a small loan run past due and grace. Before anyone marks it, the record shows nothing available, Rillo and the pay-later shop both refuse, and an on-time repayment earns no tier.", record: "demo/runs" },
  { phase: "aftergrace", title: "A promotion needs the score; late after grace is a default", lead: "Contract 0.4.4 on chain. The lifecycle's borrower, held down by its score, repays a qualifying loan on time and gets no promotion it couldn't use. The second ME ID leaves a loan past grace, is refused a vault deposit, and repays it itself: the contract books a default.", record: "demo/runs" },
  { phase: "vault", title: "Vault money past grace stays put", lead: "Contract 0.4.5 on chain. The second ME ID fills its vault just before grace ends. Afterwards it can't take the money back and AutoRepay won't touch the loan; the keeper's MarkDefault spends the vault first, and since it covers the loan, the loan closes late and no default is booked.", record: "demo/runs" },
  { phase: "renew", title: "A commitment counts while its deposit is locked", lead: "Contract 0.4.6 on chain. The second ME ID commits for the first time and steps up to tier 1; a second commitment while the first is locked is refused. The first borrower's commitment from 0.3.1 lapsed at the upgrade; a new locked deposit renews the +30 and leaves the tier alone. When the deposits unlock, the +30 lapses with no transaction.", record: "demo/runs" },
  { phase: "agents", title: "The agents, on their own runs", lead: "Started by hand or by GitHub Actions (agents.yml), with their own keys, outside the scripted run: each acts only when its rules say so. An AI model ran the agent's line through the MCP server, and one of its repayments came late (demo/runs, .ai.md). The demo agent's line stays open.", record: "demo/runs" },
];

const DEPLOY_MEMOS: Record<string, string> = {
  "rillo deploy: propose multisig as admin": "deploy_propose_admin",
  "rillo deploy: multisig proposes accepting admin": "deploy_ms_propose",
  "rillo deploy: second signer votes yes": "deploy_ms_vote",
  "rillo deploy: multisig executes accept_admin": "deploy_ms_execute",
  "rillo deploy: multisig proposes migrate": "migrate_propose",
  "rillo deploy: second signer votes yes on migrate": "migrate_vote",
  "rillo deploy: multisig executes migrate": "migrate_execute",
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
  /** A correction we publish next to a reason the chain can't take back (ERRATA). */
  erratum?: string;
  /** Mock entries have no real transaction behind them. */
  mock?: boolean;
}

/**
 * Reasons on chain that say something wrong. The chain keeps them as written, so the
 * page shows the correction beside them instead of hiding them (agents/README.md).
 */
export const ERRATA: Record<string, string> = {
  FC441B1C85FCD235DF4CCE575EFBDC48BF93FFBA6708A2DDEDA39D6987F501A5:
    "Correction: 0.5 MEC was the cap being cleared, not the new limit; the limit went back to 1 MEC (tier 2, before 0.4.3 let the score cap it). The 10 minutes are how long the cap had held. The reason checker now refuses a figure in the wrong role and falls back to the template.",
};

export const memoStepId = (memo: string): string | null => {
  const m = memo.match(/^rillo demo: ([a-z_]+)$/);
  if (m) return m[1];
  const app = memo.match(/^rillo app: (borrow|repay|deposit|withdraw|fund vault)$/);
  if (app) return `app_${app[1].replace(" ", "_")}`;
  const growth = memo.match(/^rillo growth: ([a-z_]+)$/);
  if (growth) return `growth_${growth[1]}`;
  const paylater = memo.match(/^rillo paylater: ([a-z_]+)$/);
  if (paylater) return `paylater_${paylater[1]}`;
  if (/^rillo-paylater \d/.test(memo)) return "paylater_upload";
  if (memo === "rillo link: ME sub-account") return "link_sub_account";
  const line = memo.match(/^rillo line: (offer|accept)$/);
  if (line) return `line_${line[1]}`;
  const link = memo.match(/^rillo link: ([a-z_]+)$/);
  if (link) return `link_${link[1]}`;
  const freeze = memo.match(/^rillo freeze: ([a-z_]+?)(?:_\d+)?$/);
  if (freeze) return `freeze_${freeze[1]}`;
  const aftergrace = memo.match(/^rillo aftergrace: ([a-z_]+)$/);
  if (aftergrace) return `aftergrace_${aftergrace[1]}`;
  const vault = memo.match(/^rillo vault: ([a-z_]+)$/);
  if (vault) return `vault_${vault[1]}`;
  const climb = memo.match(/^rillo climb: ([a-z_0-9]+)$/);
  if (climb) return `climb_${climb[1]}`;
  const renew = memo.match(/^rillo renew: ([a-z_]+)$/);
  if (renew) return `renew_${renew[1]}`;
  const overdue = memo.match(/^rillo overdue: ([a-z_]+)$/);
  if (overdue) return `overdue_${overdue[1]}`;
  if (memo === "rillo mcp: agent_borrow") return "ai_borrow";
  if (memo === "rillo mcp: repay") return "ai_repay";
  if (/^rillo underwriter: /.test(memo)) return "agents_underwriter";
  if (/^rillo keeper: /.test(memo)) return "agents_keeper";
  return DEPLOY_MEMOS[memo] ?? null;
};

export const phaseOf = (e: { step: StepDef | null }): Phase => e.step?.phase ?? "run";

// Typed mock: every value has the exact shape the contract's schema declares
// (types.ts is generated from it). Used until the demo copy is deployed, and
// whenever ?mock=1 is set. Every screen that shows it says so.

import type { AgentLine, Config, CreditResponse, LenderResponse, Loan, PoolResponse } from "./types";
import type { MeId } from "../lib/lcd";
import { STEPS, type RunEntry } from "./run";

export const MOCK = {
  contract: "me1gna7cw7h2jp9wmc0j6taz3jqk6njzdyxlgsu2ndq7l753qzwwwtsu0njqm",
  borrower: "me1pyf505zafcp6qyg9tdn5xyxyhqgsjxzpft6nlz",
  frozen: "me1gnzcuyxv8cpnarcdkyl5s723lm6gjaxe8vkq6f",
  newcomer: "me1ws6vmmkxdzd54qnkn0fudcexhucy459yx2c33m",
  lender: "me1v5mmlkcwth6fwmrdcm6fggtm788u7r302568c8",
  agent: "me1wxnx9g8xdfq249jk60ugjrd7qjm5fmx8klnzml",
  keeper: "me12gpmekq59wtmkjgxl9xs7tr0ydtd2zcqu2k40t",
  underwriter: "me1h46k0aa5j90ttfd9rpdhfz0v50m76889hzyc8p",
  multisig: "me1fcl5m9kx03v5wemlu963qfuze03xklakc5nku95z0kjmavypa87qsew57x",
  signers: ["me1gp87qktvqr88x3qk82n3mac9cjnmvsn5anx3ur", "me1w9mv0qfnhg3tu4hkewvy40msxk9nuldn9q3fkd", "me15f3qj7kp54753cusstwc3w37pqvjky22806455"],
};

const T0 = Date.now();
const ns = (ms: number) => (BigInt(Math.floor(ms)) * 1_000_000n).toString();

export const mockConfig: Config = {
  admin: MOCK.multisig,
  denom: "umec",
  underwriter: MOCK.underwriter,
  treasury: MOCK.keeper,
  min_kyc_level: 2,
  loan_term_secs: 600,
  grace_secs: 300,
  autorepay_window_secs: 120,
  fee_bps: 100,
  protocol_fee_bps: 1000,
  junior_weight_bps: 30000,
  min_junior_ratio_bps: 1000,
  limit_ladder: ["20000000", "50000000", "100000000", "200000000"],
  min_utilization_bps: 5000,
  min_promotion_age_secs: 60,
  promotion_cooldown_secs: 60,
  max_active_loans: 2,
  line_offer_secs: 600,
  max_agent_lines: 3,
  commitment_denom: "umec",
  commitment_min_amount: "4000000",
  paused: false,
};

export const mockPool: PoolResponse = {
  pool: { idle: "5180000", lent: "5000000", protocol_fees: "20000", vaults: "0" },
  senior: { total_shares: "5000000000000", total_assets: "5045000", unrecovered_loss: "0" },
  first_loss: { total_shares: "5000000000000", total_assets: "5135000", unrecovered_loss: "0" },
  senior_share_price: "1.009",
  first_loss_share_price: "1.027",
  first_loss_ratio_bps: 5044,
  new_loans_open: true,
};

const DID = { borrower: "2611290001234", frozen: "2611290005678", newcomer: "2611290009012" };

export const mockMeIds: Record<string, MeId | null> = {
  [MOCK.borrower]: { did: DID.borrower, active: true, level: 2 },
  [MOCK.frozen]: { did: DID.frozen, active: true, level: 2 },
  [MOCK.newcomer]: { did: DID.newcomer, active: true, level: 2 },
  [MOCK.lender]: null,
  [MOCK.agent]: null,
  [MOCK.keeper]: null,
};

const loan = (p: Partial<Loan> & Pick<Loan, "id" | "did" | "principal" | "status">): Loan => ({
  owner: MOCK.borrower,
  recipient: MOCK.borrower,
  agent: null,
  fee: ((BigInt(p.principal) + 99n) / 100n).toString(), // 1%, rounded up (contract.rs loan_fee)
  repaid: "0",
  opened_at: ns(T0 - 30_000),
  due_at: ns(T0 + 570_000),
  closed_at: null,
  limit_at_open: "50000000",
  ...p,
});

// One timeline for every sample: the recorded run starts at RUN0 (loans #1 to #4),
// then the frozen sample borrows (#5, #6), then the run's borrower earns tier 1
// back (#7) and has #8 open now. Seconds below are offsets from RUN0.
const RUN0 = T0 - 3 * 3_600_000;
const at = (s: number) => ns(RUN0 + s * 1000);
const MEC = (m: number) => String(Math.round(m * 1e8));
export const mockLoans: Record<string, Loan[]> = {
  [DID.borrower]: [
    loan({ id: 8, did: DID.borrower, principal: MEC(0.25), status: "active", opened_at: ns(T0 - 38_000), due_at: ns(T0 + 562_000), limit_at_open: MEC(0.5) }),
    loan({ id: 7, did: DID.borrower, principal: MEC(0.1), status: "repaid", repaid: MEC(0.101), opened_at: ns(T0 - 400_000), due_at: ns(T0 + 200_000), closed_at: ns(T0 - 20_000), limit_at_open: MEC(0.2) }),
    loan({ id: 4, did: DID.borrower, principal: MEC(0.05), status: "recovered", repaid: MEC(0.0505), opened_at: at(588), due_at: at(1188), closed_at: at(1506), limit_at_open: MEC(0.5) }),
    loan({ id: 3, did: DID.borrower, recipient: MOCK.agent, agent: MOCK.agent, principal: MEC(0.05), status: "repaid", repaid: MEC(0.0505), opened_at: at(96), due_at: at(696), closed_at: at(582), limit_at_open: MEC(0.5) }),
    loan({ id: 2, did: DID.borrower, principal: MEC(0.05), status: "repaid", repaid: MEC(0.0505), opened_at: at(84), due_at: at(684), closed_at: at(690), limit_at_open: MEC(0.5) }),
    loan({ id: 1, did: DID.borrower, principal: MEC(0.1), status: "repaid", repaid: MEC(0.101), opened_at: at(12), due_at: at(612), closed_at: at(78), limit_at_open: MEC(0.2) }),
  ],
  [DID.frozen]: [
    loan({ id: 6, did: DID.frozen, owner: MOCK.frozen, recipient: MOCK.frozen, principal: MEC(0.05), status: "defaulted", opened_at: at(1800), due_at: at(2400), limit_at_open: MEC(0.5) }),
    loan({ id: 5, did: DID.frozen, owner: MOCK.frozen, recipient: MOCK.frozen, principal: MEC(0.1), status: "repaid", repaid: MEC(0.101), opened_at: at(1600), due_at: at(2200), closed_at: at(1700), limit_at_open: MEC(0.2) }),
  ],
  [DID.newcomer]: [],
};

const record = (did: string, r: Partial<CreditResponse["record"]>): CreditResponse["record"] => ({
  did,
  first_seen: ns(T0 - 3_600_000),
  loans_taken: 0,
  active_loans: 0,
  repaid_on_time: 0,
  repaid_late: 0,
  defaults: 0,
  unresolved_defaults: 0,
  total_borrowed: "0",
  total_repaid: "0",
  outstanding: "0",
  tier: 0,
  last_promoted_at: null,
  cap: null,
  commitment_verified: false,
  last_activity: ns(T0 - 30_000),
  ...r,
});

const score = (onTime: number, late: number, defaults: number, unresolved: number) => {
  const on_time_bonus = Math.min(onTime * 25, 300);
  const late_penalty = late * 30;
  const default_penalty = defaults * 150;
  const unresolved_penalty = unresolved * 100;
  const s = Math.min(850, Math.max(300, 500 + on_time_bonus - late_penalty - default_penalty - unresolved_penalty));
  return { score: s, base: 500, on_time_bonus, commitment_bonus: 0, late_penalty, default_penalty, unresolved_penalty };
};

export const mockCredit: Record<string, CreditResponse> = {
  [MOCK.borrower]: {
    did: DID.borrower,
    record: record(DID.borrower, {
      loans_taken: 6,
      active_loans: 1,
      repaid_on_time: 3,
      repaid_late: 1,
      defaults: 1,
      total_borrowed: MEC(0.6),
      total_repaid: MEC(0.3535),
      outstanding: MEC(0.2525),
      tier: 1,
      first_seen: at(12),
      last_promoted_at: ns(T0 - 20_000),
    }),
    score: score(3, 1, 1, 0),
    limit: "50000000",
    available: "24750000",
    next_tier_limit: "100000000",
    next_promotion_after: ns(T0 + 40_000),
    frozen: false,
  },
  [MOCK.frozen]: {
    did: DID.frozen,
    record: record(DID.frozen, {
      loans_taken: 2,
      repaid_on_time: 1,
      defaults: 1,
      unresolved_defaults: 1,
      total_borrowed: MEC(0.15),
      total_repaid: MEC(0.101),
      outstanding: MEC(0.0505),
      tier: 0,
      first_seen: at(1600),
      last_promoted_at: at(1700),
    }),
    score: score(1, 0, 1, 1),
    limit: "0",
    available: "0",
    next_tier_limit: null,
    next_promotion_after: at(1760),
    frozen: true,
  },
  [MOCK.newcomer]: {
    did: DID.newcomer,
    record: record(DID.newcomer, {}),
    score: score(0, 0, 0, 0),
    limit: "20000000",
    available: "20000000",
    next_tier_limit: "50000000",
    next_promotion_after: null,
    frozen: false,
  },
};

export const mockLastPromotion: Record<string, { promotion: string; timeMs: number; loanId: number }> = {
  [DID.borrower]: { promotion: "promoted", timeMs: T0 - 20_000, loanId: 7 },
  [DID.frozen]: { promotion: "promoted", timeMs: RUN0 + 1_700_000, loanId: 5 },
};

export const mockLender: Record<string, LenderResponse> = {
  [MOCK.lender]: {
    address: MOCK.lender,
    senior_shares: "5000000000000",
    senior_value: "5045000",
    first_loss_shares: "5000000000000",
    first_loss_value: "5135000",
    senior_unlocks_at: null,
    first_loss_unlocks_at: null,
  },
};

export const mockVault: Record<string, string> = { [DID.borrower]: "0", [DID.frozen]: "0", [DID.newcomer]: "0" };

export const mockLines: Record<string, AgentLine[]> = {
  [DID.borrower]: [
    {
      agent: MOCK.agent,
      owner: MOCK.borrower,
      did: DID.borrower,
      cap: "5000000",
      outstanding: "0",
      expires_at: null,
      revoked: false,
      opened_at: ns(T0 - 300_000),
    },
  ],
};

export const mockBalances: Record<string, bigint> = {
  [MOCK.borrower]: 61_000_000n,
  [MOCK.frozen]: 2_000_000n,
  [MOCK.newcomer]: 200_000_000n,
  [MOCK.lender]: 150_000_000n,
};

// What agents/underwriter writes for this step (its template; checked by agents/test/reason.test.mjs's validator)
export const MOCK_REASON = "Cap lowered to 0.25 MEC from 0.5 MEC: 3 loans opened in 10 minutes.";

/** The admin as read from chain: the 2-of-3 multisig and its signers. */
export const mockAdmin = { address: MOCK.multisig, multisig: { threshold: 2, voters: MOCK.signers } };

const DETAIL: Record<string, string> = {
  ms_pause_propose: "Proposal #1 opened: 1 of 2 votes",
  ms_pause_vote: "Proposal #1: 2 of 2 votes, passed",
  ms_pause_execute: "Proposal #1 executed: Rillo paused",
  refused_paused: "Refused: borrowing is paused",
  ms_unpause_propose: "Proposal #2 opened: 1 of 2 votes",
  refused_single_signer: "Refused: proposal must have passed",
  ms_unpause_vote: "Proposal #2: 2 of 2 votes, passed",
  ms_unpause_execute: "Proposal #2 executed: Rillo unpaused",
  accept_agent_line: "Accepted by the agent: line live",
  deposit_senior: "0.05 MEC into senior",
  deposit_first_loss: "0.05 MEC into first-loss",
  borrow_on_time: "Loan #1: 0.10 MEC, owes 0.101 MEC",
  repay_on_time: "On time after 66 s: moved up to tier 1",
  borrow_late: "Loan #2: 0.05 MEC",
  open_agent_line: "Offered: cap 0.05 MEC, waiting for the agent",
  agent_borrow: "Loan #3: 0.05 MEC to the agent, owed by the borrower",
  underwriter_lower: "Cap 0.25 MEC",
  fund_vault: "0.0505 MEC into the vault",
  auto_repay: "Loan #3 repaid from the vault, on time",
  borrow_default: "Loan #4: 0.05 MEC",
  repay_late: "Loan #2 repaid late: down to tier 0",
  mark_default: "Loss 0.05 MEC: first-loss paid 0.05, senior paid 0",
  refused_frozen: "Refused: credit is frozen for this ME ID",
  refused_second_wallet: "Skipped: needs ME to move the ME ID to a second wallet",
  recover: "Loan #4 recovered: ME ID unfrozen",
  revoke_agent_line: "Line closed",
};
const OFFSET_S: Record<string, number> = {
  ms_pause_propose: 0, ms_pause_vote: 6, ms_pause_execute: 12, refused_paused: 18, ms_unpause_propose: 24, refused_single_signer: 30,
  ms_unpause_vote: 36, ms_unpause_execute: 42,
  deposit_senior: 48, deposit_first_loss: 54, borrow_on_time: 60, repay_on_time: 126, borrow_late: 132, open_agent_line: 138, accept_agent_line: 144,
  agent_borrow: 150, underwriter_lower: 156, fund_vault: 162, auto_repay: 636, borrow_default: 642, repay_late: 744, mark_default: 1548,
  refused_frozen: 1554, refused_second_wallet: 1554, recover: 1560, revoke_agent_line: 1566,
};
const SIGNER: Record<string, number> = { ms_pause_propose: 0, ms_pause_vote: 1, ms_pause_execute: 2, ms_unpause_propose: 0, refused_single_signer: 0, ms_unpause_vote: 1, ms_unpause_execute: 2 };

// demo/run.mjs skips step 14 unless a second wallet really holds the borrower's
// ME ID (only ME can arrange that on testnet), so the mock leaves it out too.
export const mockRun: RunEntry[] = STEPS.filter((s) => (s.phase ?? "run") === "run" && s.id !== "refused_second_wallet").map((step, i) => ({
  step,
  memo: `rillo demo: ${step.id}`,
  hash: "MOCK" + String(i + 1).padStart(2, "0"),
  signer: step.actor === "signer" ? MOCK.signers[SIGNER[step.id] ?? 0] : step.actor === "borrower" ? MOCK.borrower : step.actor === "agent" ? MOCK.agent : step.actor === "lender" ? MOCK.lender : step.actor === "underwriter" ? MOCK.underwriter : MOCK.keeper,
  timeMs: RUN0 + OFFSET_S[step.id] * 1000,
  height: 5_600_000 + Math.round(OFFSET_S[step.id] / 5),
  ok: !step.refused,
  detail: DETAIL[step.id],
  ...(step.id === "underwriter_lower" ? { reason: MOCK_REASON } : {}),
  mock: true,
}));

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
};

const T0 = Date.now();
const ns = (ms: number) => (BigInt(Math.floor(ms)) * 1_000_000n).toString();

export const mockConfig: Config = {
  admin: MOCK.keeper,
  denom: "umec",
  underwriter: MOCK.keeper,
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
  fee: (BigInt(p.principal) / 100n).toString(),
  repaid: "0",
  opened_at: ns(T0 - 30_000),
  due_at: ns(T0 + 570_000),
  closed_at: null,
  limit_at_open: "50000000",
  ...p,
});

export const mockLoans: Record<string, Loan[]> = {
  [DID.borrower]: [
    loan({ id: 7, did: DID.borrower, principal: "25000000", status: "active", opened_at: ns(T0 - 38_000), due_at: ns(T0 + 562_000), limit_at_open: "50000000" }),
    loan({ id: 3, did: DID.borrower, principal: "10000000", status: "repaid", repaid: "10100000", opened_at: ns(T0 - 400_000), due_at: ns(T0 + 200_000), closed_at: ns(T0 - 320_000), limit_at_open: "20000000" }),
  ],
  [DID.frozen]: [
    loan({ id: 5, did: DID.frozen, owner: MOCK.frozen, recipient: MOCK.frozen, principal: "5000000", status: "defaulted", opened_at: ns(T0 - 1_500_000), due_at: ns(T0 - 900_000), limit_at_open: "20000000" }),
    loan({ id: 2, did: DID.frozen, owner: MOCK.frozen, recipient: MOCK.frozen, principal: "10000000", status: "repaid", repaid: "10100000", opened_at: ns(T0 - 2_400_000), due_at: ns(T0 - 1_800_000), closed_at: ns(T0 - 2_300_000), limit_at_open: "20000000" }),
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
      loans_taken: 2,
      active_loans: 1,
      repaid_on_time: 1,
      total_borrowed: "35000000",
      total_repaid: "10100000",
      outstanding: "25250000",
      tier: 1,
      last_promoted_at: ns(T0 - 20_000),
    }),
    score: score(1, 0, 0, 0),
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
      total_borrowed: "15000000",
      total_repaid: "10100000",
      outstanding: "5050000",
      tier: 0,
      last_promoted_at: ns(T0 - 2_300_000),
    }),
    score: score(1, 0, 1, 1),
    limit: "0",
    available: "0",
    next_tier_limit: null,
    next_promotion_after: ns(T0 - 2_240_000),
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
  [DID.borrower]: { promotion: "promoted", timeMs: T0 - 20_000, loanId: 3 },
  [DID.frozen]: { promotion: "promoted", timeMs: T0 - 2_300_000, loanId: 2 },
};

export const mockLender: Record<string, LenderResponse> = {
  [MOCK.lender]: {
    address: MOCK.lender,
    senior_shares: "5000000000000",
    senior_value: "5045000",
    first_loss_shares: "5000000000000",
    first_loss_value: "5135000",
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

const DETAIL: Record<string, string> = {
  deposit_senior: "0.05 MEC into senior",
  deposit_first_loss: "0.05 MEC into first-loss",
  borrow_on_time: "Loan #1: 0.10 MEC, owes 0.101 MEC",
  repay_on_time: "On time after 66 s: moved up to tier 1",
  borrow_late: "Loan #2: 0.05 MEC",
  open_agent_line: "Cap 0.05 MEC",
  agent_borrow: "Loan #3: 0.05 MEC to the agent, owed by the borrower",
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
  deposit_senior: 0, deposit_first_loss: 6, borrow_on_time: 12, repay_on_time: 78, borrow_late: 84, open_agent_line: 90,
  agent_borrow: 96, fund_vault: 102, auto_repay: 582, borrow_default: 588, repay_late: 690, mark_default: 1494,
  refused_frozen: 1500, refused_second_wallet: 1500, recover: 1506, revoke_agent_line: 1512,
};

// demo/run.mjs skips step 14 unless a second wallet really holds the borrower's
// ME ID (only ME can arrange that on testnet), so the mock leaves it out too.
export const mockRun: RunEntry[] = STEPS.filter((s) => s.id !== "refused_second_wallet").map((step, i) => ({
  step,
  memo: `rillo demo: ${step.id}`,
  hash: "MOCK" + String(i + 1).padStart(2, "0"),
  signer: step.actor === "borrower" ? MOCK.borrower : step.actor === "agent" ? MOCK.agent : step.actor === "lender" ? MOCK.lender : MOCK.keeper,
  timeMs: T0 - 1_600_000 + OFFSET_S[step.id] * 1000,
  height: 5_600_000 + Math.round(OFFSET_S[step.id] / 5),
  ok: !step.refused,
  detail: DETAIL[step.id],
  mock: true,
}));

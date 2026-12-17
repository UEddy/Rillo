// One data API for every screen, backed by the live contract or the typed mock.

import { RILLO_CONTRACT, DENOM, PAYLATER_SHOP, isMock } from "../config";
import * as lcd from "../lib/lcd";
import type { MeId, Block } from "../lib/lcd";
import type { AgentLine, AgentLinesResponse, Commitment, Config, CreditResponse, LenderResponse, LineOffer, Loan, LoansResponse, PoolResponse } from "./types";
import { stepById, memoStepId, ERRATA, type RunEntry } from "./run";
import { mecNumber, shortAddr } from "../lib/format";
import * as M from "./mock";

export interface LastPromotion {
  promotion: string;
  timeMs: number;
  loanId: number;
  hash?: string;
}

/** What one lender put in and took out, per layer, from the chain's events. */
export interface LenderFlows {
  depositedSenior: bigint;
  depositedFirst: bigint;
  withdrawnSenior: bigint;
  withdrawnFirst: bigint;
}

/** Who holds Rillo's admin: a cw3 multisig (with its threshold and signers), or one address. */
export interface Admin {
  address: string;
  multisig: { threshold: number; voters: string[] } | null;
}

export interface Api {
  mock: boolean;
  contract: string;
  config(): Promise<Config>;
  pool(): Promise<PoolResponse>;
  meId(address: string): Promise<MeId | null>;
  creditByAddress(address: string): Promise<CreditResponse>;
  /** The main account a wallet linked itself to (contract 0.4.0: an ME ID's EVM sub-account); null if none. */
  linkedWallet(address: string): Promise<string | null>;
  /** The same record asked for by ME ID alone, with no address: the key the contract stores it under. */
  creditByDid(did: string): Promise<CreditResponse>;
  loansByDid(did: string): Promise<Loan[]>;
  lastPromotion(did: string): Promise<LastPromotion | null>;
  /** Loans of this ME ID whose repayment booked a default (0.4.4: repaid by the borrower after due + grace). */
  bookedDefaults(did: string): Promise<number[]>;
  lender(address: string): Promise<LenderResponse>;
  vault(did: string): Promise<string>;
  /** 0.4.6: the fixed deposit behind the commitment bonus and until when it counts (null: none yet) */
  commitment(did: string): Promise<Commitment | null>;
  agentLinesByDid(did: string): Promise<AgentLine[]>;
  /** The credit line an agent address borrows on, if any (agents have no ME ID of their own). */
  agentLine(agent: string): Promise<AgentLine | null>;
  /** Offers from this ME ID still waiting for their agent to accept. */
  agentOffersByDid(did: string): Promise<LineOffer[]>;
  admin(): Promise<Admin>;
  balance(address: string): Promise<bigint>;
  lenderFlows(address: string): Promise<LenderFlows>;
  block(): Promise<Block>;
  run(): Promise<RunEntry[]>;
  /** Every loan the contract has marked defaulted, oldest first, with who paid the loss. */
  defaults(): Promise<DefaultEntry[]>;
  /** What the sample pay-later shop (contracts/rillo-paylater) would say to this address now; null without a shop. */
  paylaterQuote(address: string): Promise<PaylaterQuote | null>;
}

/** contracts/rillo-paylater's QuoteResponse. */
export interface PaylaterQuote {
  eligible: boolean;
  reason: string | null;
  did: string | null;
  rillo_tier: number | null;
  max_amount: string;
  open_order: number | null;
}

export interface DefaultEntry {
  hash: string;
  timeMs: number;
  loanId: string;
  loss: string;
  firstLoss: string;
  senior: string;
  /** The loan's status now: "recovered" once the borrower has repaid it after the default. */
  status?: string;
  writtenOff?: boolean;
}

const delay = <T>(v: T, ms = 120) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const notFound = (what: string) => Promise.reject(new lcd.ChainError(what, "DID not found"));

const mockApi: Api = {
  mock: true,
  contract: M.MOCK.contract,
  config: () => delay(M.mockConfig),
  pool: () => delay(M.mockPool),
  meId: (a) => delay(a in M.mockMeIds ? M.mockMeIds[a] : null),
  creditByAddress: (a) => (M.mockCredit[a] ? delay(M.mockCredit[a]) : notFound("this address has no ME ID")),
  linkedWallet: () => delay(null),
  creditByDid: (d) => {
    const hit = Object.values(M.mockCredit).find((c) => c.record.did === d);
    return hit ? delay(hit) : notFound("no credit record for this ME ID");
  },
  loansByDid: (d) => delay(M.mockLoans[d] ?? []),
  lastPromotion: (d) => delay(M.mockLastPromotion[d] ?? null),
  bookedDefaults: () => delay([]),
  lender: (a) =>
    delay(
      M.mockLender[a] ?? { address: a, senior_shares: "0", senior_value: "0", first_loss_shares: "0", first_loss_value: "0", senior_unlocks_at: null, first_loss_unlocks_at: null },
    ),
  vault: (d) => delay(M.mockVault[d] ?? "0"),
  commitment: () => delay(null),
  agentLinesByDid: (d) => delay(M.mockLines[d] ?? []),
  agentLine: (g) => delay(Object.values(M.mockLines).flat().find((l) => l.agent === g) ?? null),
  agentOffersByDid: () => delay([]),
  admin: () => delay(M.mockAdmin),
  balance: (a) => delay(M.mockBalances[a] ?? 0n),
  lenderFlows: (a) =>
    delay(
      a === M.MOCK.lender
        ? { depositedSenior: 5_000_000n, depositedFirst: 5_000_000n, withdrawnSenior: 0n, withdrawnFirst: 0n }
        : { depositedSenior: 0n, depositedFirst: 0n, withdrawnSenior: 0n, withdrawnFirst: 0n },
    ),
  block: () => delay({ height: 5_612_345, timeMs: Date.now() - 2_000 }),
  run: () => delay(M.mockRun, 200),
  defaults: () => delay([]),
  paylaterQuote: () => delay(null),
};

/**
 * The sample shop's refusals in plain words. Its amounts are in umec; and when Rillo's query fails, wasmd
 * hides Rillo's reason from the calling contract ("Querier contract error: codespace: wasm, code: 9"),
 * so the shop can only say that Rillo had no record. For an address with no ME ID, that is why.
 */
function shopWords(reason: string): string {
  if (reason.startsWith("Rillo has no record to go on for this address")) return "Rillo has no record for this address (no ME ID)";
  return reason.replace(/\b(\d{6,})\b/g, (n) => `${mecNumber(n)} MEC`);
}

/** Turn a run transaction's wasm attributes into one plain line. */
function describe(id: string | null, t: lcd.TxResponse): string {
  const a = (k: string) => lcd.wasmAttr(t.events, k);
  const m = (k: string) => (a(k) ? `${mecNumber(a(k)!)} MEC` : "");
  if (t.code !== 0) {
    const reason = lcd.contractReason(t.raw_log) ?? t.raw_log;
    if (id?.startsWith("paylater_") || id === "link_checkout_main") return `Refused: ${shopWords(reason)}`;
    return `Refused: ${reason}`;
  }
  if (id === "link_sub_account") {
    const m = t.tx.body.messages[0] as { sub_account?: string };
    return `ME now lists ${shortAddr(m.sub_account ?? "")} as this ME ID's sub-account`;
  }
  if (id === "growth_fund_lender" || id === "link_gas" || id === "overdue_fund" || id === "aftergrace_gas" || id === "renew_fund") {
    const m = t.tx.body.messages[0] as { amount?: { amount: string }[] };
    const to = id === "link_gas" ? "EVM wallet" : id === "overdue_fund" ? "new borrower, for gas" : id === "aftergrace_gas" ? "borrower, for gas" : id === "renew_fund" ? "borrower, for its deposit" : "lender";
    return `${mecNumber(m.amount?.[0]?.amount ?? "0")} MEC sent to the ${to}`;
  }
  if (id === "growth_grant_gas") {
    const m = t.tx.body.messages[0] as {
      allowance?: { allowance?: { spend_limit?: { amount: string }[]; expiration?: string }; allowed_messages?: string[] };
    };
    const inner = m.allowance?.allowance;
    return `Gas allowance up to ${mecNumber(inner?.spend_limit?.[0]?.amount ?? "0")} MEC, contract calls only, until ${inner?.expiration?.slice(0, 10) ?? "?"}`;
  }
  if (id === "fixed_deposit" || id === "renew_fixed_deposit" || id === "renew_fixed_deposit_main") {
    const p = t.tx.body.messages[0] as { principal?: { amount?: string }; term?: string };
    const fid = t.events.find((e) => e.type === "fixed_deposit_for_sct_prompt")?.attributes.find((x) => x.key === "id")?.value;
    return `ME fixed deposit ${fid ?? ""}: ${mecNumber(p.principal?.amount ?? "0")} MEC locked for ${p.term ?? "?"} day`;
  }
  if (id === "paylater_upload") {
    const code = t.events.find((e) => e.type === "store_code")?.attributes.find((x) => x.key === "code_id")?.value;
    return `Code ${code ?? "?"}: the shop's own contract`;
  }
  if (id === "paylater_instantiate") return "The shop reads Rillo's config and opens";
  switch (a("action")) {
    case "checkout":
      return `Order #${a("order_id")}: ${m("amount")} paid to the seller at once. Rillo said tier ${a("rillo_tier")}, score ${a("rillo_score")}; the shop fronts up to ${m("max")}`;
    case "pay":
      return `Order #${a("order_id")} paid back: ${m("amount")}, ${a("on_time") === "true" ? "on time" : "late"}`;
    case "fund":
      return `${m("amount")} into the shop's float`;
    case "rillo/deposit":
      return `${m("amount")} into ${a("tranche") === "first_loss" ? "first-loss" : "senior"}`;
    case "rillo/borrow":
    case "rillo/agent_borrow":
      return `Loan #${a("loan_id")}: ${m("principal")}, owes ${mecNumber(BigInt(a("principal") ?? "0") + BigInt(a("fee") ?? "0"))} MEC`;
    case "rillo/repay":
    case "rillo/auto_repay": {
      const p = a("promotion");
      const late = a("on_time") === "false" && a("closed") === "true";
      // 0.4.4: repaid after due + grace books a default
      const after = a("default_booked") === "true";
      return `Loan #${a("loan_id")} ${a("status")}${after ? " after grace: booked as a default" : late ? " (late)" : ""}${p === "promoted" ? ": moved up to tier " + a("tier") : a("tier") !== undefined ? `, tier ${a("tier")}` : ""}`;
    }
    case "rillo/default":
      return `Loss ${m("loss")}: first-loss paid ${mecNumber(a("first_loss_absorbed") ?? "0")}, senior paid ${mecNumber(a("senior_absorbed") ?? "0")}`;
    case "rillo/verify_commitment":
    {
      // 0.4.6: the +30 counts until the deposit unlocks; a renewal brings it back without a step up
      const until = a("locked_until");
      const when = until ? `, counts until ${new Date(Number(until) * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC` : "";
      return `ME fixed deposit ${a("fixed_deposit_id")} verified${a("renewal") === "true" ? " (a renewal)" : ""}${when}: tier ${a("tier")}, score ${a("score")}`;
    }
    case "rillo/fund_vault":
      return `${m("amount")} into the vault`;
    case "rillo/offer_agent_line":
      return `Offered: cap ${m("cap")}, waiting for the agent`;
    case "rillo/accept_agent_line":
      return "Accepted by the agent: line live";
    case "propose":
      return `Proposal #${a("proposal_id")} opened: 1 of 2 votes`;
    case "vote":
      return `Proposal #${a("proposal_id")}: ${a("status") === "Passed" ? "2 of 2 votes, passed" : "vote counted"}`;
    case "execute": {
      if (a("to")) return `Proposal #${a("proposal_id")} executed: Rillo migrated ${a("from")} to ${a("to")}`;
      const paused = a("paused");
      return `Proposal #${a("proposal_id")} executed${paused === "true" ? ": Rillo paused" : paused === "false" ? ": Rillo unpaused" : ""}`;
    }
    case "rillo/propose_admin":
      return `Admin hand-over offered to ${shortAddr(a("pending") ?? "")}: it must accept`;
    case "rillo/accept_admin":
      return `Rillo's admin is now ${shortAddr(a("admin") ?? "")}`;
    case "rillo/link_wallet":
      return `Linked to ${shortAddr(a("main") ?? "")}: ME ID ${a("did")}'s record now answers for this wallet`;
    case "rillo/unlink_wallet":
      return "Link ended";
    case "rillo/revoke_agent_line":
      return "Line closed";
    case "rillo/set_cap":
      return a("cap") === "none" ? "Cap cleared" : `Cap ${m("cap")}`;
    default:
      return id ? (stepById.get(id)?.title ?? "") : (a("action") ?? "");
  }
}

/** Who signed: a contract call's sender, an x/kyc message's creator, a bank send's from_address. */
function signerOf(t: lcd.TxResponse): string {
  const m = t.tx.body.messages[0] as { sender?: string; creator?: string; from_address?: string; account?: string } | undefined;
  return m?.sender ?? m?.creator ?? m?.from_address ?? m?.account ?? "";
}

function liveApi(contract: string): Api {
  return {
    mock: false,
    contract,
    config: () => lcd.smart<Config>(contract, { config: {} }),
    pool: () => lcd.smart<PoolResponse>(contract, { pool: {} }),
    meId: (a) => lcd.meId(a),
    creditByAddress: (a) => lcd.smart<CreditResponse>(contract, { credit_by_address: { address: a } }),
    linkedWallet: (a) => lcd.smart<string | null>(contract, { linked_wallet: { address: a } }),
    creditByDid: (d) => lcd.smart<CreditResponse>(contract, { credit: { did: d } }),
    loansByDid: async (d) => (await lcd.smart<LoansResponse>(contract, { loans_by_did: { did: d, limit: 30 } })).loans,
    lastPromotion: async (d) => {
      const txs = await lcd.repaymentsFor(contract, d, 10);
      const t = txs[0];
      if (!t) return null;
      return {
        // 0.4.4: a repayment after grace books a default; say that, not the promotion attribute
        promotion: lcd.wasmAttr(t.events, "default_booked") === "true" ? "default_booked" : (lcd.wasmAttr(t.events, "promotion") ?? "none"),
        timeMs: Date.parse(t.timestamp),
        loanId: Number(lcd.wasmAttr(t.events, "loan_id") ?? 0),
        hash: t.txhash,
      };
    },
    bookedDefaults: async (d) =>
      (await lcd.repaymentsFor(contract, d, 50))
        .filter((t) => lcd.wasmAttr(t.events, "default_booked") === "true")
        .map((t) => Number(lcd.wasmAttr(t.events, "loan_id") ?? 0)),
    lender: (a) => lcd.smart<LenderResponse>(contract, { lender: { address: a } }),
    vault: (d) => lcd.smart<string>(contract, { vault: { did: d } }),
    commitment: (d) => lcd.smart<Commitment | null>(contract, { commitment: { did: d } }),
    agentLinesByDid: async (d) => (await lcd.smart<AgentLinesResponse>(contract, { agent_lines_by_did: { did: d } })).lines,
    agentLine: (g) =>
      lcd.smart<AgentLine>(contract, { agent_line: { agent: g } }).catch((e) => {
        if (e instanceof lcd.ChainError) return null;
        throw e;
      }),
    balance: (a) => lcd.balance(a, DENOM),
    lenderFlows: async (a) => {
      const txs = await lcd.lenderTxs(contract, a);
      const f: LenderFlows = { depositedSenior: 0n, depositedFirst: 0n, withdrawnSenior: 0n, withdrawnFirst: 0n };
      for (const t of txs) {
        if (t.code !== 0) continue;
        const action = lcd.wasmAttr(t.events, "action");
        const first = lcd.wasmAttr(t.events, "tranche") === "first_loss";
        const amt = BigInt(lcd.wasmAttr(t.events, "amount") ?? "0");
        if (action === "rillo/deposit") first ? (f.depositedFirst += amt) : (f.depositedSenior += amt);
        if (action === "rillo/withdraw") first ? (f.withdrawnFirst += amt) : (f.withdrawnSenior += amt);
      }
      return f;
    },
    block: () => lcd.latestBlock(),
    agentOffersByDid: async (d) => (await lcd.smart<AgentLinesResponse>(contract, { agent_lines_by_did: { did: d } })).offers,
    admin: async () => {
      const { admin } = await lcd.smart<Config>(contract, { config: {} });
      try {
        const th = await lcd.smart<{ absolute_count?: { weight: number } }>(admin, { threshold: {} });
        const vs = await lcd.smart<{ voters: { addr: string }[] }>(admin, { list_voters: { limit: 30 } });
        return { address: admin, multisig: { threshold: th.absolute_count?.weight ?? 0, voters: vs.voters.map((v) => v.addr) } };
      } catch {
        return { address: admin, multisig: null };
      }
    },
    paylaterQuote: (address) =>
      PAYLATER_SHOP ? lcd.smart<PaylaterQuote>(PAYLATER_SHOP, { quote: { address } }) : Promise.resolve(null),
    defaults: async () => {
      const txs = await lcd.actionTxs(contract, "rillo/default");
      return Promise.all(
        txs.map(async (t) => {
          const loanId = lcd.wasmAttr(t.events, "loan_id") ?? "";
          // the loan's status now: a defaulted loan can since have been repaid (recovered)
          const loan = await lcd.smart<Loan>(contract, { loan: { id: Number(loanId) } }).catch(() => null);
          return {
            hash: t.txhash,
            timeMs: Date.parse(t.timestamp),
            loanId,
            loss: lcd.wasmAttr(t.events, "loss") ?? "0",
            firstLoss: lcd.wasmAttr(t.events, "first_loss_absorbed") ?? "0",
            senior: lcd.wasmAttr(t.events, "senior_absorbed") ?? "0",
            status: loan?.status,
            writtenOff: loan?.written_off ?? false,
          };
        }),
      );
    },
    run: async () => {
      // the admin's proposals and votes are transactions on the multisig, not on Rillo
      const { admin } = await lcd.smart<Config>(contract, { config: {} });
      // refused transactions carry no wasm events; ME's fee split names the contract's creator on them
      const ours = new Set([contract, admin, ...(PAYLATER_SHOP ? [PAYLATER_SHOP] : [])]);
      const toUs = (t: lcd.TxResponse) => ours.has((t.tx.body.messages[0] as { contract?: string } | undefined)?.contract ?? "");
      const creator = await lcd.contractCreator(contract).catch(() => "");
      const [own, adm, byCreator, bySponsor, shop] = await Promise.all([
        lcd.contractTxs(contract),
        admin === contract ? [] : lcd.contractTxs(admin).catch(() => []),
        creator ? lcd.creatorTxs(creator).then((ts) => ts.filter(toUs)).catch(() => []) : [],
        // demo/growth.mjs: the creator key funds the lender and grants gas; neither is a contract call
        // demo/paylater.mjs: the same key uploads and opens the sample shop
        // demo/link.mjs and demo/overdue.mjs: and sends the linked wallet, or the second borrower, its gas money
        // demo/renew.mjs: and the first borrower the rest of its deposit money; demo/climb.mjs: the third ME ID its gas money
        creator ? lcd.senderTxs(creator).then((ts) => ts.filter((t) => /^(rillo growth: |rillo paylater: |rillo-paylater \d|rillo link: |rillo overdue: |rillo aftergrace: |rillo renew: |rillo climb: )/.test(t.tx.body.memo))).catch(() => []) : [],
        PAYLATER_SHOP ? lcd.contractTxs(PAYLATER_SHOP).catch(() => []) : [],
      ]);
      // the fixed deposit behind a verified commitment is a tx to ME's wstaking module, not to Rillo
      const committers = [
        ...new Set(own.filter((t) => lcd.wasmAttr(t.events, "action") === "rillo/verify_commitment").map((t) => t.tx.body.messages[0]?.sender ?? "")),
      ].filter(Boolean);
      const deposits = (await Promise.all(committers.map((c) => lcd.sctDepositTxs(c).catch(() => [])))).flat();
      // a linked wallet's ME sub-account is bound by its main account in ME's x/kyc, not through Rillo
      const mains = [
        ...new Set(own.filter((t) => lcd.wasmAttr(t.events, "action") === "rillo/link_wallet").map((t) => lcd.wasmAttr(t.events, "main") ?? "")),
      ].filter(Boolean);
      const binds = (
        await Promise.all(mains.map((m) => lcd.senderTxs(m).then((ts) => ts.filter((t) => t.tx.body.memo === "rillo link: ME sub-account")).catch(() => [])))
      ).flat();
      const seen = new Set<string>();
      const txs = [...own, ...adm, ...byCreator, ...bySponsor, ...shop, ...deposits, ...binds]
        .filter((t) => (seen.has(t.txhash) ? false : (seen.add(t.txhash), true)))
        .sort((x, y) => Number(x.height) - Number(y.height));
      return txs
        .filter((t) => memoStepId(t.tx.body.memo))
        .map((t) => {
          const id = memoStepId(t.tx.body.memo);
          return {
            step: id ? (stepById.get(id) ?? null) : null,
            memo: t.tx.body.memo,
            hash: t.txhash,
            signer: signerOf(t),
            timeMs: Date.parse(t.timestamp),
            height: Number(t.height),
            ok: t.code === 0,
            detail: describe(id, t) + (t.tx.auth_info?.fee?.granter ? "; gas paid by Rillo's sponsor" : ""),
            ...(lcd.wasmAttr(t.events, "action") === "rillo/set_cap" ? { reason: lcd.wasmAttr(t.events, "reason") } : {}),
            ...(ERRATA[t.txhash] ? { erratum: ERRATA[t.txhash] } : {}),
          };
        });
    },
  };
}

let current: Api | null = null;
export function api(): Api {
  if (!current) current = isMock() ? mockApi : liveApi(RILLO_CONTRACT);
  return current;
}

// A model of the Rillo contract's paths the agents touch, for the simulated run.
//
// It follows contracts/rillo-credit/src/contract.rs line for line on: open_loan,
// exec_borrow, exec_agent_borrow, apply_payment, exec_repay, exec_auto_repay,
// exec_mark_default, exec_set_cap, exec_open_line, exec_revoke_line,
// exec_fund_vault; score.rs compute / credit_limit / available_credit; pool.rs
// apply_fee / apply_loss / apply_recovery / junior_ratio_ok. Error texts are
// error.rs's. Deposits are simplified (shares 1:1): no agent reads share prices.
//
// It is a model, not the contract: the contract's own 43 tests cover the contract.
// What this model guarantees is that the agents are exercised against responses
// with the contract's exact query shapes (checked against the app's typed mock
// in test/shapes.test.mjs), including its refusals.

const ns = (s) => (BigInt(s) * 1_000_000_000n).toString();
const B = (v) => BigInt(v);

export class ContractError extends Error {}

export class MockChain {
  constructor({ cfg, time = 1_800_000_000, meIds = {}, balances = {} }) {
    this.cfg = { ...cfg, limit_ladder: [...cfg.limit_ladder] };
    this.contract = "me1rillomockcontract0000000000000000000000000000000000000000";
    this.time = time;
    this.height = 1_000;
    this.pool = { idle: 0n, lent: 0n, protocol_fees: 0n, vaults: 0n };
    this.senior = { total_shares: 0n, total_assets: 0n, unrecovered_loss: 0n };
    this.junior = { total_shares: 0n, total_assets: 0n, unrecovered_loss: 0n };
    this.records = new Map();
    this.loans = new Map();
    this.seq = 0;
    this.lines = new Map();
    this.offers = new Map(); // `${did}|${agent}` -> offer
    this.vaults = new Map();
    this.meIds = new Map(Object.entries(meIds));
    this.balances = new Map(Object.entries(balances).map(([k, v]) => [k, B(v)]));
    this.txs = [];
    this.broadcasts = 0;
  }

  advance(secs) {
    this.time += secs;
    this.height += Math.max(1, Math.round(secs / 5));
  }

  // ---------------------------------------------------------------- helpers

  record(did) {
    if (!this.records.has(did)) {
      const t = ns(this.time);
      this.records.set(did, {
        did, first_seen: t, loans_taken: 0, active_loans: 0, repaid_on_time: 0, repaid_late: 0, defaults: 0, unresolved_defaults: 0,
        total_borrowed: 0n, total_repaid: 0n, outstanding: 0n, tier: 0, last_promoted_at: null, cap: null, commitment_verified: false, last_activity: t,
      });
    }
    return this.records.get(did);
  }

  verified(addr) {
    const id = this.meIds.get(addr);
    if (!id) throw new ContractError("this address has no ME ID");
    if (!id.active) throw new ContractError("ME ID is not active");
    if (id.level < this.cfg.min_kyc_level) throw new ContractError(`ME ID verification level ${id.level} is below the required level ${this.cfg.min_kyc_level}`);
    return id;
  }

  /** 0.4.3: the tier the limit is read from, held down by the score (score.rs effective_tier). */
  effectiveTier(tier, score) {
    const floors = [0, 300, 400]; // TIER_MIN_SCORE: tier 1 300, tier 2 and up 400
    while (tier > 0 && score < floors[Math.min(tier, floors.length - 1)]) tier--;
    return tier;
  }

  limit(rec) {
    if (rec.unresolved_defaults > 0) return 0n;
    const tier = this.effectiveTier(rec.tier, this.score(rec).score);
    const lad = B(this.cfg.limit_ladder[Math.min(tier, this.cfg.limit_ladder.length - 1)]);
    return rec.cap === null ? lad : rec.cap < lad ? rec.cap : lad;
  }

  /** The newest active loan of `did` past due + grace (0.4.2/0.4.3), if any. */
  pastGrace(did) {
    for (const l of [...this.loans.values()].sort((x, y) => y.id - x.id))
      if (l.did === did && l.status === "active" && this.time > Number(BigInt(l.due_at) / 1_000_000_000n) + Number(this.cfg.grace_secs)) return l;
    return null;
  }

  available(rec) {
    const l = this.limit(rec);
    return l > rec.outstanding ? l - rec.outstanding : 0n;
  }

  score(r) {
    const on_time_bonus = Math.min(r.repaid_on_time * 25, 300);
    const commitment_bonus = r.commitment_verified ? 30 : 0;
    const late_penalty = r.repaid_late * 30;
    const default_penalty = r.defaults * 150;
    const unresolved_penalty = r.unresolved_defaults * 100;
    const score = Math.min(850, Math.max(300, 500 + on_time_bonus + commitment_bonus - late_penalty - default_penalty - unresolved_penalty));
    return { score, base: 500, on_time_bonus, commitment_bonus, late_penalty, default_penalty, unresolved_penalty };
  }

  juniorOk() {
    const total = this.senior.total_assets + this.junior.total_assets;
    if (total === 0n) return true;
    return this.junior.total_assets * 10_000n >= total * B(this.cfg.min_junior_ratio_bps);
  }

  applyFee(fee) {
    if (fee === 0n) return;
    const protocol = (fee * B(this.cfg.protocol_fee_bps)) / 10_000n;
    const rest = fee - protocol;
    const sw = this.senior.total_assets * 10_000n;
    const jw = this.junior.total_assets * B(this.cfg.junior_weight_bps);
    if (sw + jw === 0n) {
      this.pool.protocol_fees += fee;
      return;
    }
    const s = (rest * sw) / (sw + jw);
    const j = rest - s;
    this.pool.protocol_fees += protocol;
    this.pool.idle += s + j;
    this.senior.total_assets += s;
    this.junior.total_assets += j;
  }

  pay(addr, funds) {
    const amt = funds.filter((f) => f.denom === this.cfg.denom).reduce((s, f) => s + B(f.amount), 0n);
    if (amt === 0n) throw new ContractError(`No ${this.cfg.denom} tokens sent`);
    const bal = this.balances.get(addr) ?? 0n;
    if (bal < amt) throw new ContractError(`insufficient funds: ${bal}${this.cfg.denom} is smaller than ${amt}${this.cfg.denom}`);
    this.balances.set(addr, bal - amt);
    return amt;
  }

  send(addr, amt) {
    this.balances.set(addr, (this.balances.get(addr) ?? 0n) + amt);
  }

  // ---------------------------------------------------------------- execute (contract.rs)

  execute(sender, msg, funds = []) {
    const [name, a] = Object.entries(msg)[0];
    const attrs = (o) => Object.entries(o).map(([key, value]) => ({ key, value: String(value) }));
    const cfg = this.cfg;
    const now = this.time;

    const openLoan = (did, owner, recipient, agent, amount) => {
      if (cfg.paused) throw new ContractError("borrowing is paused");
      if (amount === 0n) throw new ContractError("amount must be greater than zero");
      const rec = this.record(did);
      if (rec.unresolved_defaults > 0) throw new ContractError("credit is frozen for this ME ID until defaulted debt is repaid");
      const late = this.pastGrace(did); // 0.4.2: an unmarked loan past grace blocks too
      if (late) throw new ContractError(`loan ${late.id} of this ME ID is past due and grace: repay it first`);
      if (rec.active_loans >= cfg.max_active_loans) throw new ContractError(`too many active loans for this ME ID (max ${cfg.max_active_loans})`);
      const fee = (amount * B(cfg.fee_bps) + 9_999n) / 10_000n; // rounds up (contract.rs loan_fee)
      const limit = this.limit(rec);
      const avail = this.available(rec);
      if (amount + fee > avail) throw new ContractError(`requested ${amount + fee} exceeds available credit ${avail}`);
      if (!this.juniorOk() || (cfg.min_junior_ratio_bps > 0 && this.junior.total_assets === 0n)) throw new ContractError("first-loss layer is below the minimum ratio; new loans are paused");
      if (amount > this.pool.idle) throw new ContractError(`pool has ${this.pool.idle} idle liquidity, ${amount} requested`);
      this.pool.idle -= amount;
      this.pool.lent += amount;
      const id = ++this.seq;
      const loan = {
        id, did, owner, recipient, agent, principal: amount, fee, repaid: 0n, opened_at: ns(now), due_at: ns(now + Number(cfg.loan_term_secs)),
        closed_at: null, status: "active", limit_at_open: limit,
      };
      this.loans.set(id, loan);
      rec.loans_taken += 1;
      rec.active_loans += 1;
      rec.total_borrowed += amount;
      rec.outstanding += amount + fee;
      rec.last_activity = ns(now);
      this.send(recipient, amount);
      return loan;
    };
    const loanAttrs = (action, l) => ({ action, loan_id: l.id, did: l.did, owner: l.owner, recipient: l.recipient, principal: l.principal, fee: l.fee, due_at: Number(BigInt(l.due_at) / 1_000_000_000n) });

    // byBorrower: a Repay; the vault's payments (AutoRepay, MarkDefault) pass false (0.4.4)
    const applyPayment = (loan, amount, byBorrower = false) => {
      if (loan.status !== "active" && loan.status !== "defaulted") throw new ContractError("loan is not active");
      const owed = loan.principal + loan.fee - loan.repaid;
      const pay = amount < owed ? amount : owed;
      const refund = amount - pay;
      const prinOut = loan.principal > loan.repaid ? loan.principal - loan.repaid : 0n;
      const principalPart = pay < prinOut ? pay : prinOut;
      const feePart = pay - principalPart;
      loan.repaid += pay;
      const wasDefaulted = loan.status === "defaulted";
      if (wasDefaulted) {
        // apply_recovery
        if (principalPart > 0n) {
          this.pool.idle += principalPart;
          const s = principalPart < this.senior.unrecovered_loss ? principalPart : this.senior.unrecovered_loss;
          this.senior.unrecovered_loss -= s;
          this.senior.total_assets += s;
          const rest = principalPart - s;
          const j = rest < this.junior.unrecovered_loss ? rest : this.junior.unrecovered_loss;
          this.junior.unrecovered_loss -= j;
          this.junior.total_assets += rest;
        }
      } else {
        this.pool.lent -= principalPart;
        this.pool.idle += principalPart;
      }
      this.applyFee(feePart);
      if (loan.agent) {
        const line = this.lines.get(loan.agent);
        if (line && line.did === loan.did) line.outstanding = line.outstanding > principalPart ? line.outstanding - principalPart : 0n;
      }
      const rec = this.record(loan.did);
      rec.total_repaid += pay;
      rec.outstanding = rec.outstanding > pay ? rec.outstanding - pay : 0n;
      rec.last_activity = ns(now);
      const closed = loan.principal + loan.fee - loan.repaid === 0n;
      const onTime = BigInt(ns(now)) <= BigInt(loan.due_at);
      let promotion = "none";
      let defaultBooked = false;
      if (closed) {
        loan.closed_at = ns(now);
        if (wasDefaulted) {
          loan.status = "recovered";
          rec.unresolved_defaults = Math.max(0, rec.unresolved_defaults - 1);
        } else {
          loan.status = "repaid";
          rec.active_loans = Math.max(0, rec.active_loans - 1);
          if (onTime) {
            const usedEnough = loan.principal * 10_000n >= loan.limit_at_open * B(cfg.min_utilization_bps);
            if (usedEnough) rec.repaid_on_time += 1; // dust loans earn no score
            const top = cfg.limit_ladder.length - 1;
            if (rec.unresolved_defaults > 0) promotion = "frozen";
            else if (rec.tier >= top) promotion = "top_tier";
            else if (!usedEnough) promotion = "low_utilization";
            else if (now < Number(BigInt(loan.opened_at) / 1_000_000_000n) + Number(cfg.min_promotion_age_secs)) promotion = "too_young";
            else if (rec.last_promoted_at && now < Number(BigInt(rec.last_promoted_at) / 1_000_000_000n) + Number(cfg.promotion_cooldown_secs)) promotion = "cooldown";
            else if (this.effectiveTier(rec.tier + 1, this.score(rec).score) <= rec.tier) promotion = "score"; // 0.4.4
            else promotion = "promoted";
            if (promotion === "promoted" && this.pastGrace(loan.did)) promotion = "overdue"; // 0.4.3
            if (promotion === "promoted") {
              rec.tier += 1;
              rec.last_promoted_at = ns(now);
            }
          } else if (byBorrower && now > Number(BigInt(loan.due_at) / 1_000_000_000n) + Number(cfg.grace_secs)) {
            rec.defaults += 1; // 0.4.4: repaid after grace is a default
            rec.tier = 0;
            defaultBooked = true;
          } else {
            rec.repaid_late += 1;
            rec.tier = Math.max(0, rec.tier - 1);
          }
        }
      }
      return {
        refund,
        attrs: { ...(defaultBooked ? { default_booked: "true" } : {}), loan_id: loan.id, did: loan.did, paid: pay, remaining: loan.principal + loan.fee - loan.repaid, closed, on_time: closed && onTime, status: loan.status, promotion, tier: rec.tier, score: this.score(rec).score },
      };
    };

    switch (name) {
      case "deposit": {
        const amt = this.pay(sender, funds);
        const t = a.tranche === "senior" ? this.senior : this.junior;
        t.total_assets += amt;
        t.total_shares += amt;
        this.pool.idle += amt;
        return attrs({ action: "rillo/deposit", tranche: a.tranche, amount: amt });
      }
      case "borrow": {
        if (funds.length) throw new ContractError("This message does no accept funds");
        const id = this.verified(sender);
        const l = openLoan(id.did, sender, sender, null, B(a.amount));
        return attrs(loanAttrs("rillo/borrow", l));
      }
      case "agent_borrow": {
        if (funds.length) throw new ContractError("This message does no accept funds");
        const line = this.lines.get(sender);
        if (!line) throw new ContractError("agent line not found");
        if (line.revoked || (line.expires_at && now >= Number(BigInt(line.expires_at) / 1_000_000_000n))) throw new ContractError("agent line is revoked or expired");
        const owner = this.verified(line.owner);
        if (owner.did !== line.did) throw new ContractError("agent line is revoked or expired");
        const amount = B(a.amount);
        const room = line.cap > line.outstanding ? line.cap - line.outstanding : 0n;
        if (amount > room) throw new ContractError(`requested ${amount} exceeds available credit ${room}`);
        const l = openLoan(line.did, line.owner, sender, sender, amount);
        line.outstanding += amount;
        return attrs({ ...loanAttrs("rillo/agent_borrow", l), agent: sender });
      }
      case "repay": {
        const amt = this.pay(sender, funds);
        const loan = this.loans.get(Number(a.loan_id));
        if (!loan) throw new ContractError(`loan ${a.loan_id} not found`);
        const out = applyPayment(loan, amt, true);
        if (out.refund > 0n) this.send(sender, out.refund);
        return attrs({ action: "rillo/repay", payer: sender, ...(out.refund > 0n ? { refund: out.refund } : {}), ...out.attrs });
      }
      case "auto_repay": {
        const loan = this.loans.get(Number(a.loan_id));
        if (!loan) throw new ContractError(`loan ${a.loan_id} not found`);
        if (loan.status === "active") {
          if (now + Number(cfg.autorepay_window_secs) < Number(BigInt(loan.due_at) / 1_000_000_000n)) throw new ContractError("auto-repay is only allowed within the repayment window");
          // 0.4.5: past its own grace the loan is MarkDefault's
          if (now > Number(BigInt(loan.due_at) / 1_000_000_000n) + Number(cfg.grace_secs))
            throw new ContractError(`loan ${loan.id} of this ME ID is past due and grace: repay it first`);
        } else if (loan.status !== "defaulted") throw new ContractError("loan is not active");
        // a same-ME-ID loan past its grace period gets the vault first (contract.rs defaultable_sibling)
        for (const other of this.loans.values()) {
          if (other.id !== loan.id && other.did === loan.did && other.status === "active" && now > Number(BigInt(other.due_at) / 1_000_000_000n) + Number(cfg.grace_secs))
            throw new ContractError(`loan ${other.id} of the same ME ID is past its grace period: it gets the vault first`);
        }
        const bal = this.vaults.get(loan.did) ?? 0n;
        if (bal === 0n) throw new ContractError("vault balance is empty");
        const owed = loan.principal + loan.fee - loan.repaid;
        const pay = bal < owed ? bal : owed;
        this.vaults.set(loan.did, bal - pay);
        this.pool.vaults -= pay;
        const out = applyPayment(loan, pay);
        return attrs({ action: "rillo/auto_repay", ...out.attrs });
      }
      case "mark_default": {
        const loan = this.loans.get(Number(a.loan_id));
        if (!loan) throw new ContractError(`loan ${a.loan_id} not found`);
        if (loan.status !== "active") throw new ContractError("loan is not active");
        if (now <= Number(BigInt(loan.due_at) / 1_000_000_000n) + Number(cfg.grace_secs)) throw new ContractError("loan is not past its grace period yet");
        // the borrower's vault pays first (contract.rs exec_mark_default)
        const vbal = this.vaults.get(loan.did) ?? 0n;
        let vaultPaid = 0n;
        if (vbal > 0n) {
          const owedNow = loan.principal + loan.fee - loan.repaid;
          const vpay = vbal < owedNow ? vbal : owedNow;
          this.vaults.set(loan.did, vbal - vpay);
          this.pool.vaults -= vpay;
          const out = applyPayment(loan, vpay);
          vaultPaid = vpay;
          if (out.attrs.closed) return attrs({ action: "rillo/auto_repay", instead_of: "default", ...out.attrs });
        }
        const loss = loan.principal > loan.repaid ? loan.principal - loan.repaid : 0n;
        this.pool.lent = this.pool.lent > loss ? this.pool.lent - loss : 0n;
        const j = loss < this.junior.total_assets ? loss : this.junior.total_assets;
        this.junior.total_assets -= j;
        this.junior.unrecovered_loss += j;
        const s = loss - j < this.senior.total_assets ? loss - j : this.senior.total_assets;
        this.senior.total_assets -= s;
        this.senior.unrecovered_loss += s;
        loan.status = "defaulted";
        const rec = this.record(loan.did);
        rec.active_loans = Math.max(0, rec.active_loans - 1);
        rec.defaults += 1;
        rec.unresolved_defaults += 1;
        rec.tier = 0;
        rec.last_activity = ns(now);
        return attrs({ action: "rillo/default", loan_id: loan.id, did: loan.did, loss, first_loss_absorbed: j, senior_absorbed: s, vault_paid: vaultPaid, score: this.score(rec).score });
      }
      case "set_cap": {
        if (sender !== cfg.underwriter && sender !== cfg.admin) throw new ContractError("unauthorized");
        if (!a.did) throw new ContractError("this address has no ME ID");
        const rec = this.record(a.did);
        rec.cap = a.cap === null || a.cap === undefined ? null : B(a.cap);
        return attrs({ action: "rillo/set_cap", did: a.did, cap: rec.cap === null ? "none" : rec.cap, effective_limit: this.limit(rec), by: sender, reason: [...String(a.reason)].slice(0, 280).join("") });
      }
      // contract.rs 0.3: a line starts as an offer; only the named agent makes it live
      case "open_agent_line": {
        const owner = this.verified(sender);
        if (a.agent === sender || a.agent === this.contract) throw new ContractError("an agent cannot be its owner");
        if (B(a.cap) === 0n) throw new ContractError("amount must be greater than zero");
        const old = this.lines.get(a.agent);
        if (old && old.did === owner.did && (!old.revoked || old.outstanding > 0n)) throw new ContractError("this address already has an agent line");
        const live = [...this.lines.values()].filter((l) => l.did === owner.did && !l.revoked).length;
        const pending = [...this.offers.values()].filter((o) => o.did === owner.did && o.agent !== a.agent && now < Number(BigInt(o.accept_by) / 1_000_000_000n)).length;
        if (live + pending >= cfg.max_agent_lines) throw new ContractError(`too many agent lines for this ME ID (max ${cfg.max_agent_lines})`);
        const accept_by = ns(now + Number(cfg.line_offer_secs));
        this.offers.set(`${owner.did}|${a.agent}`, { agent: a.agent, owner: sender, did: owner.did, cap: B(a.cap), expires_at: a.expires_at ?? null, offered_at: ns(now), accept_by });
        return attrs({ action: "rillo/offer_agent_line", did: owner.did, owner: sender, agent: a.agent, cap: a.cap, accept_by: now + Number(cfg.line_offer_secs) });
      }
      case "accept_agent_line": {
        const key = `${a.did}|${sender}`;
        const o = this.offers.get(key);
        if (!o) throw new ContractError("agent line not found");
        if (now >= Number(BigInt(o.accept_by) / 1_000_000_000n)) throw new ContractError("this line offer has expired; the owner can offer it again");
        const ownerId = this.verified(o.owner);
        if (ownerId.did !== o.did) throw new ContractError("agent line is revoked or expired");
        const old = this.lines.get(sender);
        if (old && (!old.revoked || old.outstanding > 0n)) throw new ContractError("this address already has an agent line");
        const live = [...this.lines.values()].filter((l) => l.did === o.did && !l.revoked).length;
        if (live >= cfg.max_agent_lines) throw new ContractError(`too many agent lines for this ME ID (max ${cfg.max_agent_lines})`);
        this.lines.set(sender, { agent: sender, owner: o.owner, did: o.did, cap: o.cap, outstanding: 0n, expires_at: o.expires_at, revoked: false, opened_at: ns(now) });
        this.offers.delete(key);
        return attrs({ action: "rillo/accept_agent_line", did: o.did, owner: o.owner, agent: sender, cap: o.cap });
      }
      case "reject_agent_line": {
        const key = `${a.did}|${sender}`;
        if (!this.offers.has(key)) throw new ContractError("agent line not found");
        this.offers.delete(key);
        return attrs({ action: "rillo/reject_agent_line", did: a.did, agent: sender });
      }
      case "cancel_agent_line": {
        const id = this.meIds.get(sender);
        if (!id) throw new ContractError("unauthorized");
        const key = `${id.did}|${a.agent}`;
        if (!this.offers.has(key)) throw new ContractError("agent line not found");
        this.offers.delete(key);
        return attrs({ action: "rillo/cancel_agent_line", did: id.did, agent: a.agent });
      }
      case "revoke_agent_line": {
        const line = this.lines.get(a.agent);
        if (!line) throw new ContractError("agent line not found");
        if (line.owner !== sender) throw new ContractError("unauthorized");
        line.revoked = true;
        return attrs({ action: "rillo/revoke_agent_line", agent: a.agent, outstanding: line.outstanding });
      }
      case "fund_vault": {
        const amt = this.pay(sender, funds);
        const id = this.verified(sender);
        const late = this.pastGrace(id.did); // 0.4.4
        if (late) throw new ContractError(`loan ${late.id} of this ME ID is past due and grace: repay it first`);
        const bal = (this.vaults.get(id.did) ?? 0n) + amt;
        this.vaults.set(id.did, bal);
        this.pool.vaults += amt;
        return attrs({ action: "rillo/fund_vault", did: id.did, amount: amt, balance: bal });
      }
      default:
        throw new ContractError(`mock chain: ${name} is not modelled`);
    }
  }

  // ---------------------------------------------------------------- queries (contract.rs query)

  query(msg) {
    const [name, a] = Object.entries(msg)[0];
    const S = (v) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x)));
    const loanOut = (l) => S({ ...l, agent: l.agent ?? null });
    switch (name) {
      case "config":
        return S(this.cfg);
      case "pool": {
        const total = this.senior.total_assets + this.junior.total_assets;
        const ratio = total === 0n ? 0 : Number((this.junior.total_assets * 10_000n) / total);
        const open = !this.cfg.paused && this.juniorOk() && !(this.cfg.min_junior_ratio_bps > 0 && this.junior.total_assets === 0n);
        return S({ pool: this.pool, senior: this.senior, first_loss: this.junior, senior_share_price: "1", first_loss_share_price: "1", first_loss_ratio_bps: ratio, new_loans_open: open });
      }
      case "credit":
      case "credit_by_address": {
        let did = a.did;
        if (name === "credit_by_address") {
          const id = this.meIds.get(a.address);
          if (!id) throw Object.assign(new Error("this address has no ME ID: query wasm contract failed"), { status: 500 });
          did = id.did;
        }
        const exists = this.records.has(did);
        const rec = exists ? this.records.get(did) : { ...this.record(did) };
        if (!exists) this.records.delete(did);
        // 0.4.5: the next limit the record can reach (a score-held record reaches its own tier's first)
        const next = rec.unresolved_defaults === 0 ? (this.cfg.limit_ladder[this.effectiveTier(rec.tier, this.score(rec).score) + 1] ?? null) : null;
        return S({
          did,
          record: rec,
          score: this.score(rec),
          limit: this.limit(rec),
          available: this.pastGrace(did) ? 0n : this.available(rec), // 0.4.3
          next_tier_limit: next,
          next_promotion_after: rec.last_promoted_at ? ns(Number(BigInt(rec.last_promoted_at) / 1_000_000_000n) + Number(this.cfg.promotion_cooldown_secs)) : null,
          frozen: rec.unresolved_defaults > 0,
        });
      }
      case "loan": {
        const l = this.loans.get(Number(a.id));
        if (!l) throw Object.assign(new Error("rillo_credit::state::Loan not found: query wasm contract failed"), { status: 500 });
        return loanOut(l);
      }
      case "loans_by_did":
      case "loans": {
        const lim = Math.min(a.limit ?? 30, 100);
        const after = a.start_after ?? 0;
        const all = [...this.loans.values()].filter((l) => (name === "loans" || l.did === a.did) && l.id > after).sort((x, y) => x.id - y.id);
        return { loans: all.slice(0, lim).map(loanOut) };
      }
      case "agent_line": {
        const l = this.lines.get(a.agent);
        if (!l) throw Object.assign(new Error("rillo_credit::state::AgentLine not found: query wasm contract failed"), { status: 500 });
        return S(l);
      }
      case "agent_lines_by_did":
        return {
          lines: [...this.lines.values()].filter((l) => l.did === a.did).sort((x, y) => (x.agent < y.agent ? -1 : 1)).map(S),
          offers: [...this.offers.values()].filter((o) => o.did === a.did).sort((x, y) => (x.agent < y.agent ? -1 : 1)).map(S),
        };
      // contract.rs: open offers only (lapsed ones skipped), ordered by ME ID
      case "agent_line_offers":
        return { offers: [...this.offers.values()].filter((o) => o.agent === a.agent && this.time < Number(BigInt(o.accept_by) / 1_000_000_000n)).sort((x, y) => (x.did < y.did ? -1 : 1)).map(S) };
      case "agent_line_offer": {
        const o = this.offers.get(`${a.did}|${a.agent}`);
        return o ? S(o) : null;
      }
      case "vault":
        return (this.vaults.get(a.did) ?? 0n).toString();
      default:
        throw Object.assign(new Error(`mock chain: query ${name} is not modelled: query wasm contract failed`), { status: 500 });
    }
  }

  // ---------------------------------------------------------------- transactions

  /** Run msgs atomically; on any error roll everything back. Returns { events } or throws. */
  run(sender, msgs, { dry = false } = {}) {
    const snap = this.snapshot();
    try {
      const events = [];
      for (const m of msgs) {
        const v = m.value;
        if (v.sender !== sender) throw new ContractError("pubKey does not match signer address");
        if (v.contract !== this.contract) throw new ContractError(`no such contract ${v.contract}`);
        const msg = JSON.parse(Buffer.from(v.msg).toString("utf8"));
        const funds = (v.funds ?? []).map((f) => ({ denom: f.denom, amount: String(f.amount) }));
        events.push({ type: "execute", attributes: [{ key: "_contract_address", value: this.contract }] });
        events.push({ type: "wasm", attributes: [{ key: "_contract_address", value: this.contract }, ...this.execute(sender, msg, funds)] });
      }
      if (dry) this.restore(snap);
      return { events };
    } catch (e) {
      this.restore(snap);
      throw e;
    }
  }

  snapshot() {
    return structuredClone({
      cfg: this.cfg, pool: this.pool, senior: this.senior, junior: this.junior, records: this.records, loans: this.loans, seq: this.seq,
      lines: this.lines, offers: this.offers, vaults: this.vaults, balances: this.balances,
    });
  }

  restore(s) {
    Object.assign(this, structuredClone(s));
  }

  /** A Sender (lib/chain.mjs) for one address, signing "on" this mock chain. */
  sender(address) {
    const chain = this;
    return {
      address,
      gasPrice: { amount: "0.02", denom: "umec" },
      async simulate(msgs) {
        try {
          chain.run(address, msgs, { dry: true });
        } catch (e) {
          throw new Error(`failed to execute message; message index: 0: ${e.message}: execute wasm contract failed`);
        }
        return 200_000;
      },
      async broadcast(msgs, fee, memo) {
        chain.broadcasts += 1;
        const feeAmt = B(fee.amount[0].amount);
        if (feeAmt < 10_000n) throw new Error(`insufficient fee: ${feeAmt}umec is below the minimum 10000umec`);
        const hash = `MOCKTX${String(chain.txs.length + 1).padStart(58, "0")}`;
        chain.advance(5);
        let res;
        try {
          const { events } = chain.run(address, msgs);
          res = { code: 0, hash, height: chain.height, events, rawLog: "", gasUsed: 150_000 };
        } catch (e) {
          res = { code: 5, hash, height: chain.height, events: [], rawLog: `failed to execute message; message index: 0: ${e.message}`, gasUsed: 150_000 };
        }
        chain.txs.push({ txhash: hash, height: String(chain.height), code: res.code, timestamp: new Date(chain.time * 1000).toISOString(), events: res.events, memo, signer: address, fee });
        return res;
      },
    };
  }
}

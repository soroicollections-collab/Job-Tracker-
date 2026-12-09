// Business rules for stages and commission. Kept separate from the server so they can be tested.
//
// Commission (decided Dec 2026): each job has a BEFORE quote (the printer's price) and an AFTER
// quote (the revised price given to the client). The commission is the difference between the two
// totals (amount + VAT). It can be changed by hand on a job; every change is recorded.

export const STAGES = [
  'Job received',          // 1
  'Artwork sent',          // 2
  'Artwork approved',      // 3
  'Quote requested',       // 4
  'Quote approved',        // 5
  'LPO issued',            // 6
  'Delivered',             // 7
  'Commission received',   // 8
];

export const STAGE_LPO = 6;
export const STAGE_DELIVERED = 7;
export const STAGE_RECEIVED = 8;
export const VAT_RATE = 0.16;
// How the job came in. Direct jobs earn no commission.
export const VIA = ['Sahil', 'Direct'];

export const quoteTotal = (amount, vat) => amount == null ? null : round2(amount + (vat || 0));

/**
 * Work out the money picture for one job.
 * status: 'pipeline' before the LPO, 'owed' from "LPO issued", 'received' once fully paid or at the
 * last stage, 'none' when the job earns nothing.
 */
export function computeCommission(job) {
  const before = quoteTotal(job.bq_amount, job.bq_vat);
  // "No after quote": the client pays the printer's price, so After = Before.
  const noAfter = !!job.no_after && job.aq_amount == null;
  const after = noAfter ? before : quoteTotal(job.aq_amount, job.aq_vat);
  const difference = before != null && after != null ? round2(after - before) : null;
  const direct = job.via === 'Direct';
  const auto = direct ? 0 : difference;
  const fixed = job.commission_fixed != null;
  const expected = fixed ? job.commission_fixed : auto;

  // Money actually received: what was recorded, otherwise everything once the last stage is ticked.
  let received = job.commission_received_amount != null ? job.commission_received_amount
    : job.stage >= STAGE_RECEIVED && expected != null ? expected : 0;
  received = round2(received);
  const outstanding = expected != null ? round2(Math.max(0, expected - received)) : null;

  let status = 'pipeline';
  if (expected === 0 && received === 0) status = 'none';
  else if (expected != null && expected > 0 && received >= expected) status = 'received';
  else if (job.stage >= STAGE_RECEIVED && expected == null) status = 'received';
  // From the LPO on (and at the last stage if only part was paid) the rest is owed.
  else if (job.stage >= STAGE_LPO) status = 'owed';

  const warnings = [];
  if (job.stage >= 5 && before == null) warnings.push("The printer's Before quote hasn't been entered yet.");
  if (job.stage >= 5 && after == null && !job.no_after) warnings.push('The revised After quote for the client hasn\'t been entered yet.');
  if (difference != null && difference < 0) warnings.push('The After quote is lower than the Before quote, so the difference is negative.');

  return {
    before, after, difference, expected, received, outstanding, status, warnings, no_after: noAfter,
    mode: fixed ? 'fixed' : 'auto',
    auto,
    // The quoted amount shown on cards: the client's price if known, otherwise the printer's.
    quoted: after ?? before,
  };
}

const isCompleted = (j) => j.completed_at != null || j.stage >= STAGE_RECEIVED;

export function summarise(jobs) {
  const s = {
    total_jobs: jobs.length, active_jobs: 0, completed_jobs: 0, pending_deliveries: 0,
    before_total: 0, after_total: 0,
    commission_total: 0, commission_received: 0, commission_pending: 0, commission_due_now: 0,
    unpriced: 0,
  };
  for (const j of jobs) {
    const c = j.commission;
    if (isCompleted(j)) s.completed_jobs++; else s.active_jobs++;
    // Pending delivery: the LPO is out but the job hasn't been delivered.
    if (j.stage === STAGE_LPO && j.completed_at == null) s.pending_deliveries++;
    s.before_total += c.before || 0;
    s.after_total += c.after || 0;
    s.commission_received += c.received || 0;
    if (c.expected == null) { if (!isCompleted(j)) s.unpriced++; continue; }
    // A job filed away before its LPO (e.g. cancelled) no longer counts as money to come.
    if (j.completed_at != null && j.stage < STAGE_LPO && !c.received) continue;
    s.commission_total += Math.max(c.expected, c.received || 0);
    s.commission_pending += c.outstanding || 0;
    if (c.status === 'owed') s.commission_due_now += c.outstanding || 0;
  }
  for (const k of ['before_total', 'after_total', 'commission_total', 'commission_received', 'commission_pending', 'commission_due_now']) s[k] = round2(s[k]);
  return s;
}

export { isCompleted };
export function round2(n) { return Math.round(n * 100) / 100; }

// Business rules for stages and commission. Kept separate from the server so they can be tested.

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
export const STAGE_RECEIVED = 8;
export const DEFAULT_RATE = 0.10;
// How the job came in. Only jobs that go through Sahil earn commission; direct jobs earn none.
export const VIA = ['Sahil', 'Direct'];

/**
 * Work out the commission picture for one job.
 * - Job value: LPO amount if set, otherwise the chosen supplier quote.
 * - Rate: the job's override if set, otherwise the global rate.
 * - Status: pipeline before "LPO issued", owed from "LPO issued", received at the last stage.
 */
export function computeCommission(job, quotes, globalRate) {
  const chosen = quotes.find((q) => q.chosen) || null;
  let base = null;
  let basis = null;
  if (job.lpo_amount != null) { base = job.lpo_amount; basis = 'LPO'; }
  else if (chosen) { base = chosen.amount; basis = 'Quote'; }

  const rate = job.rate_override != null ? job.rate_override : (job.via === 'Direct' ? 0 : globalRate);
  // A job can have an exact commission amount instead of a percentage.
  const fixed = job.commission_fixed != null;
  const expected = fixed ? job.commission_fixed : base != null ? round2(base * rate) : null;

  let status = 'pipeline';
  if (fixed ? expected === 0 : rate === 0) status = 'none';
  else if (job.stage >= STAGE_RECEIVED) status = 'received';
  else if (job.stage >= STAGE_LPO) status = 'owed';

  const received = status === 'received'
    ? (job.commission_received_amount != null ? job.commission_received_amount : expected)
    : null;

  const warnings = [];
  // Plain-language reminders shown on the job.
  if (job.stage >= STAGE_LPO && !job.lpo_number && job.lpo_amount == null) {
    warnings.push('The LPO hasn\'t been recorded yet. Add it under "LPO from the client".');
  } else if (job.stage >= STAGE_LPO) {
    if (!job.lpo_number) warnings.push('The LPO number is missing.');
    if (job.lpo_amount == null) warnings.push("The LPO amount is missing, so the quote is used for now.");
  }
  if (base == null && !fixed && job.stage >= 5) warnings.push("There's no price yet. Add the supplier's quote.");

  return {
    supplier: job.supplier || (chosen ? chosen.supplier : null),
    base, basis, rate,
    rate_is_override: job.rate_override != null,
    mode: fixed ? 'fixed' : 'rate',
    expected, status, received, warnings,
  };
}

export function summarise(computedJobs) {
  const s = {
    owed: 0, owed_count: 0,
    received: 0, received_count: 0,
    pipeline: 0, pipeline_count: 0, pipeline_unpriced: 0,
  };
  for (const j of computedJobs) {
    const c = j.commission;
    if (c.status === 'none') continue;
    if (c.status === 'owed') { s.owed += c.expected || 0; s.owed_count++; }
    else if (c.status === 'received') { s.received += c.received || 0; s.received_count++; }
    // A job filed in Completed before its LPO (e.g. cancelled) is no longer money to come.
    else if (j.completed_at != null) continue;
    else {
      s.pipeline_count++;
      if (c.expected == null) s.pipeline_unpriced++;
      else s.pipeline += c.expected;
    }
  }
  for (const k of ['owed', 'received', 'pipeline']) s[k] = round2(s[k]);
  return s;
}

export function round2(n) { return Math.round(n * 100) / 100; }

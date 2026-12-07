import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeCommission, summarise } from '../lib/commission.js';

const job = (o = {}) => ({ stage: 1, lpo_amount: null, lpo_number: null, rate_override: null, commission_received_amount: null, ...o });
const q = (supplier, amount, chosen = 1) => ({ supplier, amount, chosen });

test('uses the chosen quote until an LPO amount exists', () => {
  const c = computeCommission(job({ stage: 5 }), [q('A', 50000, 0), q('B', 40000, 1)], 0.1);
  assert.equal(c.base, 40000); assert.equal(c.basis, 'Quote'); assert.equal(c.supplier, 'B'); assert.equal(c.expected, 4000);
});

test('LPO amount takes precedence over the quote', () => {
  const c = computeCommission(job({ stage: 6, lpo_amount: 45000, lpo_number: 'L1' }), [q('B', 40000)], 0.1);
  assert.equal(c.basis, 'LPO'); assert.equal(c.expected, 4500); assert.deepEqual(c.warnings, []);
});

test('per-job override beats the global rate', () => {
  const c = computeCommission(job({ rate_override: 0.125 }), [q('A', 10000)], 0.1);
  assert.equal(c.expected, 1250); assert.equal(c.rate_is_override, true);
});

test('status: pipeline before stage 6, owed at 6 and 7, received at 8', () => {
  for (const [stage, status] of [[1, 'pipeline'], [5, 'pipeline'], [6, 'owed'], [7, 'owed'], [8, 'received']]) {
    assert.equal(computeCommission(job({ stage }), [q('A', 100)], 0.1).status, status);
  }
});

test('received uses the actual amount paid if recorded', () => {
  assert.equal(computeCommission(job({ stage: 8, commission_received_amount: 900 }), [q('A', 10000)], 0.1).received, 900);
  assert.equal(computeCommission(job({ stage: 8 }), [q('A', 10000)], 0.1).received, 1000);
});

test('warns when owed but LPO details missing', () => {
  const c = computeCommission(job({ stage: 6 }), [q('A', 10000)], 0.1);
  assert.ok(c.warnings.some((w) => w.includes("LPO hasn't been recorded")));
  const half = computeCommission(job({ stage: 6, lpo_number: 'L9' }), [q('A', 10000)], 0.1);
  assert.ok(half.warnings.some((w) => w.includes('LPO amount is missing')));
});

test('summary buckets', () => {
  const mk = (stage, amount, extra = {}) => ({ commission: computeCommission(job({ stage, ...extra }), amount ? [q('A', amount)] : [], 0.1) });
  const s = summarise([mk(2, 10000), mk(3, null), mk(6, 20000), mk(7, 30000), mk(8, 5000, { commission_received_amount: 400 })]);
  assert.deepEqual(s, { owed: 5000, owed_count: 2, received: 400, received_count: 1, pipeline: 1000, pipeline_count: 2, pipeline_unpriced: 1 });
});

test('direct jobs earn no commission and stay out of the totals', () => {
  const c = computeCommission(job({ stage: 6, via: 'Direct' }), [q('Forecast', 11600)], 0.1);
  assert.equal(c.rate, 0); assert.equal(c.expected, 0); assert.equal(c.status, 'none');
  const sahil = computeCommission(job({ stage: 6, via: 'Sahil' }), [q('Forecast', 11600)], 0.1);
  assert.equal(sahil.expected, 1160); assert.equal(sahil.status, 'owed');
  assert.deepEqual(summarise([{ commission: c }, { commission: sahil }]).owed, 1160);
});

test('a fixed commission amount replaces the percentage', () => {
  const c = computeCommission(job({ stage: 6, commission_fixed: 3000 }), [q('A', 10000)], 0.1);
  assert.equal(c.expected, 3000); assert.equal(c.mode, 'fixed'); assert.equal(c.status, 'owed');
  const d = computeCommission(job({ stage: 6, via: 'Direct', commission_fixed: 500 }), [], 0.1);
  assert.equal(d.status, 'owed'); assert.equal(d.expected, 500);
});

test('rate can be raised or lowered per job', () => {
  assert.equal(computeCommission(job({ rate_override: 0.15 }), [q('A', 10000)], 0.1).expected, 1500);
  assert.equal(computeCommission(job({ rate_override: 0.05 }), [q('A', 10000)], 0.1).expected, 500);
  assert.equal(computeCommission(job({ via: 'Direct', rate_override: 0.05 }), [q('A', 10000)], 0.1).status, 'pipeline');
});

test('completed jobs: owed and paid still count, "coming later" does not', () => {
  const mk = (stage, completed_at, extra = {}) => {
    const j = { stage, via: 'Sahil', rate_override: null, commission_fixed: null, lpo_amount: null, completed_at, ...extra };
    return { ...j, commission: computeCommission(j, [{ supplier: 'X', amount: 1000, chosen: 1 }], 0.1) };
  };
  const s = summarise([
    mk(4, null), // coming later, current
    mk(4, '2026-12-07T10:00:00Z'), // coming later, but completed (cancelled) → left out
    mk(7, '2026-12-07T10:00:00Z'), // owed, completed → still owed
    mk(8, '2026-12-07T10:00:00Z', { commission_received_amount: 90 }), // paid, completed → still counted
  ]);
  assert.equal(s.pipeline, 100); assert.equal(s.pipeline_count, 1);
  assert.equal(s.owed, 100); assert.equal(s.owed_count, 1);
  assert.equal(s.received, 90); assert.equal(s.received_count, 1);
});

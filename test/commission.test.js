import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeCommission, summarise } from '../lib/commission.js';

const job = (o = {}) => ({ stage: 1, via: 'Sahil', bq_amount: null, bq_vat: null, aq_amount: null, aq_vat: null,
  commission_fixed: null, commission_received_amount: null, completed_at: null, ...o });

test('commission is the After total minus the Before total', () => {
  const c = computeCommission(job({ bq_amount: 100000, bq_vat: 16000, aq_amount: 120000, aq_vat: 19200 }));
  assert.equal(c.before, 116000); assert.equal(c.after, 139200); assert.equal(c.difference, 23200);
  assert.equal(c.expected, 23200); assert.equal(c.mode, 'auto'); assert.equal(c.quoted, 139200);
});

test('no commission figure until both quotes exist', () => {
  const c = computeCommission(job({ bq_amount: 5000 }));
  assert.equal(c.difference, null); assert.equal(c.expected, null); assert.equal(c.outstanding, null); assert.equal(c.quoted, 5000);
});

test('a hand-set commission beats the difference', () => {
  const c = computeCommission(job({ bq_amount: 100, aq_amount: 150, commission_fixed: 30 }));
  assert.equal(c.difference, 50); assert.equal(c.expected, 30); assert.equal(c.mode, 'fixed');
});

test('direct jobs earn nothing', () => {
  const c = computeCommission(job({ via: 'Direct', bq_amount: 100, aq_amount: 150 }));
  assert.equal(c.expected, 0); assert.equal(c.status, 'none');
});

test('status: pipeline before LPO, owed from LPO, received at the last stage', () => {
  for (const [stage, status] of [[1, 'pipeline'], [5, 'pipeline'], [6, 'owed'], [7, 'owed'], [8, 'received']]) {
    assert.equal(computeCommission(job({ stage, bq_amount: 100, aq_amount: 200 })).status, status);
  }
});

test('part payments: received and outstanding', () => {
  const c = computeCommission(job({ stage: 7, bq_amount: 100, aq_amount: 1100, commission_received_amount: 400 }));
  assert.equal(c.received, 400); assert.equal(c.outstanding, 600); assert.equal(c.status, 'owed');
  const paid = computeCommission(job({ stage: 7, bq_amount: 100, aq_amount: 1100, commission_received_amount: 1000 }));
  assert.equal(paid.status, 'received'); assert.equal(paid.outstanding, 0);
});

test('last stage without an amount counts the full commission as received', () => {
  const c = computeCommission(job({ stage: 8, bq_amount: 100, aq_amount: 300 }));
  assert.equal(c.received, 200); assert.equal(c.outstanding, 0);
});

test('warns about missing quotes from step 5', () => {
  const c = computeCommission(job({ stage: 5 }));
  assert.equal(c.warnings.length, 2);
});

test('summary adds up totals and counts', () => {
  const jobs = [
    job({ stage: 6, bq_amount: 100, aq_amount: 300 }),
    job({ stage: 8, bq_amount: 1000, aq_amount: 1500 }),
    job({ stage: 2 }),
    job({ stage: 3, bq_amount: 10, aq_amount: 20, completed_at: '2026-01-01' }),
  ].map((j) => ({ ...j, commission: computeCommission(j) }));
  const s = summarise(jobs);
  assert.equal(s.total_jobs, 4); assert.equal(s.active_jobs, 2); assert.equal(s.completed_jobs, 2);
  assert.equal(s.pending_deliveries, 1);
  assert.equal(s.commission_total, 700); assert.equal(s.commission_received, 500);
  assert.equal(s.commission_pending, 200); assert.equal(s.commission_due_now, 200);
  assert.equal(s.before_total, 1110); assert.equal(s.after_total, 1820);
});

test('no after quote: After equals Before, so the difference is 0 unless set by hand', () => {
  const c = computeCommission({ via: 'Sahil', stage: 6, bq_amount: 696, no_after: true });
  assert.equal(c.after, 696); assert.equal(c.difference, 0); assert.equal(c.expected, 0);
  assert.equal(c.warnings.some((w) => w.includes('After')), false);
  const fixed = computeCommission({ via: 'Sahil', stage: 6, bq_amount: 696, no_after: true, commission_fixed: 70 });
  assert.equal(fixed.expected, 70);
  // An After quote entered later wins.
  assert.equal(computeCommission({ via: 'Sahil', stage: 6, bq_amount: 696, aq_amount: 1800, no_after: true }).after, 1800);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStripeEvaluation } from './billing-evals/stripe-sandbox.mjs';
import { verifyCancellation } from './billing-evals/stripe-cancellation.mjs';

// Resume retained provider evidence after a transport failure at cancellation.
// Never manufacture a new customer to conceal an unfinished lifecycle.
const [account, consent, evidence] = process.argv.slice(2);
assert.ok(consent === '--resume-test-data' && evidence,
  'Usage: node scripts/resume-stripe-cancellation-eval.mjs acct_... --resume-test-data PRIOR_JSONL');
const rows = readFileSync(evidence, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const first = rows[0];
const last = rows.at(-1);
assert.equal(first.account, account);
assert.equal(first.mode, 'test');
assert.equal(first.suite, 'seat-verification');
assert.equal(last.step, 'failed');
assert.equal(rows.at(-2).step, 'renewal_recovered');
assert.ok(rows.every((row) => row.run === first.run));
const evaluation = createStripeEvaluation(account, 'cancellation-resume');
const { api, created, report } = evaluation;
try {
  for (const key of ['clock', 'customer', 'subscription']) {
    assert.equal(typeof last[key], 'string');
    created[key] = last[key];
  }
  const customer = api('get', `/v1/customers/${created.customer}`);
  const subscription = api('get', `/v1/subscriptions/${created.subscription}`);
  assert.equal(customer.metadata.verification_run, first.run);
  assert.equal(subscription.metadata.verification_run, first.run);
  assert.equal(customer.test_clock, created.clock);
  assert.equal(subscription.customer, created.customer);
  report('resuming', { previous_run: first.run, ...created });
  const invoices = await verifyCancellation(evaluation);
  report('passed', { previous_run: first.run, currency: first.currency,
    invoice_totals_minor: invoices.map((value) => value.total), ...created,
    scope: 'Cancellation only; earlier lifecycle evidence remains in the prior JSONL' });
} catch (error) {
  report('failed', { previous_run: first.run, ...created, reason: error.message });
  process.exitCode = 1;
} finally { evaluation.close(); }

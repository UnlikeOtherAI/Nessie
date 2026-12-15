import assert from 'node:assert/strict';
import { createStripeEvaluation } from './billing-evals/stripe-sandbox.mjs';

const [account, consent] = process.argv.slice(2);
assert.equal(consent, '--create-test-data',
  'Usage: node scripts/verify-stripe-calendar-renewal.mjs acct_... --create-test-data');
const evaluation = createStripeEvaluation(account, 'calendar-renewal');
const { api, advance, created, report, run } = evaluation;
// Include both February lengths, all 30-day months and a year rollover.
const anchor = (index) => {
  const date = new Date(Date.UTC(2028, index + 1, 0, 23, 59, 0));
  return date.getTime() / 1000;
};
try {
  const clock = api('post', '/v1/test_helpers/test_clocks', {
    frozen_time: anchor(0), name: run,
  }, 'clock');
  created.clock = clock.id;
  const product = api('post', '/v1/products', {
    name: 'Nessie calendar verification only', 'metadata[verification_run]': run,
  }, 'product');
  const price = api('post', '/v1/prices', { product: product.id, currency: 'eur', unit_amount: 299,
    'recurring[interval]': 'month', 'metadata[verification_run]': run }, 'price');
  const card = api('post', '/v1/payment_methods', { type: 'card', 'card[token]': 'tok_visa' }, 'card');
  const customer = api('post', '/v1/customers', { test_clock: clock.id, payment_method: card.id,
    'invoice_settings[default_payment_method]': card.id, 'metadata[verification_run]': run }, 'customer');
  created.customer = customer.id;
  const subscription = api('post', '/v1/subscriptions', { customer: customer.id,
    'items[0][price]': price.id, 'items[0][quantity]': 1, 'billing_mode[type]': 'classic',
    payment_behavior: 'error_if_incomplete', 'metadata[verification_run]': run }, 'subscription');
  created.subscription = subscription.id;
  report('started', { account, mode: 'test', ...created });
  const invoiceIds = new Set();
  for (let index = 0; index <= 14; index += 1) {
    if (index > 0) {
      const afterCollection = new Date((anchor(index) + 7200) * 1000).toISOString().replace(/Z$/, '');
      await advance(afterCollection);
    }
    const current = api('get', `/v1/subscriptions/${subscription.id}`);
    assert.equal(current.status, 'active');
    assert.equal(current.items.data[0].current_period_start, anchor(index));
    assert.equal(current.items.data[0].current_period_end, anchor(index + 1));
    const invoice = evaluation.invoice(current.latest_invoice);
    assert.equal(invoice.amount_paid, 299);
    assert.equal(invoice.currency, 'eur');
    assert.equal(invoiceIds.has(invoice.id), false, 'Each renewal must have its own invoice');
    invoiceIds.add(invoice.id);
    report('period_paid', { index, start: new Date(anchor(index) * 1000).toISOString(),
      end: new Date(anchor(index + 1) * 1000).toISOString(), invoice });
  }
  const invoices = api('get', '/v1/invoices', { customer: customer.id, limit: 100 });
  assert.equal(invoices.has_more, false);
  assert.equal(invoices.data.length, invoiceIds.size);
  assert.equal(invoices.data.reduce((total, value) => total + value.amount_paid, 0), 15 * 299);
  assert.equal(api('get', `/v1/customers/${customer.id}`).balance, 0);
  assert.equal(api('delete', `/v1/subscriptions/${subscription.id}`, {
    prorate: false, invoice_now: false,
  }).status, 'canceled');
  report('passed', { ...created, invoice_count: invoiceIds.size, paid_minor: 15 * 299,
    scope: 'Stripe calendar behavior only; not UOA anniversary collection' });
} catch (error) {
  report('failed', { ...created, reason: error.message });
  process.exitCode = 1;
} finally { evaluation.close(); }

import assert from 'node:assert/strict';
import { createStripeEvaluation, timestamp } from './billing-evals/stripe-sandbox.mjs';

const account = process.argv[2];
if (!/^acct_[A-Za-z0-9]+$/.test(account ?? '') || process.argv[3] !== '--create-test-data') {
  console.error('Usage: node scripts/verify-stripe-authentication-recovery.mjs acct_... --create-test-data');
  process.exit(2);
}
const evaluation = createStripeEvaluation(account, 'authentication-recovery');
const { api, advance, invoice, report, created, run } = evaluation;

function paymentState(invoiceId) {
  const full = api('get', `/v1/invoices/${invoiceId}`, { 'expand[0]': 'payments' });
  const payment = full.payments.data.find((row) => row.payment.type === 'payment_intent');
  assert.ok(payment, 'The invoice must have a payment intent');
  const id = payment.payment.payment_intent;
  const intent = api('get', `/v1/payment_intents/${typeof id === 'string' ? id : id.id}`);
  // Deliberately exclude client secrets and authentication URLs from evidence.
  return { id: intent.id, status: intent.status, amount: intent.amount,
    received: intent.amount_received, next_action: intent.next_action?.type ?? null };
}

async function verify() {
  created.clock = api('post', '/v1/test_helpers/test_clocks', {
    frozen_time: timestamp('2028-01-01T12:00:00'), name: run,
  }, 'clock').id;
  created.customer = api('post', '/v1/customers', {
    name: 'Nessie authentication verification', test_clock: created.clock,
    'metadata[verification_run]': run,
  }, 'customer').id;
  report('started', { account, mode: 'test', ...created });
  const authCard = api('post', '/v1/payment_methods/pm_card_authenticationRequired/attach', {
    customer: created.customer,
  }, 'auth-card');
  const goodCard = api('post', '/v1/payment_methods/pm_card_visa/attach', {
    customer: created.customer,
  }, 'good-card');
  const useCard = (id, key) => api('post', `/v1/customers/${created.customer}`, {
    'invoice_settings[default_payment_method]': id,
  }, key);
  useCard(authCard.id, 'initial-auth-card');
  created.product = api('post', '/v1/products', {
    name: 'Nessie authentication verification only', 'metadata[verification_run]': run,
  }, 'product').id;
  created.price = api('post', '/v1/prices', {
    product: created.product, currency: 'eur', unit_amount: 299,
    'recurring[interval]': 'month', 'metadata[verification_run]': run,
  }, 'price').id;
  const initial = api('post', '/v1/subscriptions', {
    customer: created.customer, 'items[0][price]': created.price, 'items[0][quantity]': 1,
    'billing_mode[type]': 'classic', payment_behavior: 'allow_incomplete',
    'metadata[verification_run]': run,
  }, 'subscription');
  created.subscription = initial.id;
  assert.equal(initial.status, 'incomplete');
  assert.equal(invoice(initial.latest_invoice).amount_paid, 0);
  assert.equal(paymentState(initial.latest_invoice).status, 'requires_action');
  report('initial_authentication_required', {
    ...created, invoice: invoice(initial.latest_invoice), payment: paymentState(initial.latest_invoice),
  });
  useCard(goodCard.id, 'restore-initial-card');
  const recovered = api('post', `/v1/invoices/${initial.latest_invoice}/pay`, {
    payment_method: goodCard.id,
  }, 'initial-recovery');
  const replay = api('post', `/v1/invoices/${initial.latest_invoice}/pay`, {
    payment_method: goodCard.id,
  }, 'initial-recovery');
  assert.equal(replay.id, recovered.id);
  assert.equal(invoice(initial.latest_invoice).amount_paid, 299);
  assert.equal(api('get', `/v1/subscriptions/${initial.id}`).status, 'active');
  report('initial_recovered_with_changed_card', { invoice: invoice(initial.latest_invoice) });

  await advance('2028-01-16T12:00:00');
  useCard(authCard.id, 'addition-auth-card');
  const pending = api('post', `/v1/subscriptions/${initial.id}`, {
    'items[0][id]': initial.items.data[0].id, 'items[0][quantity]': 2,
    proration_behavior: 'always_invoice', payment_behavior: 'pending_if_incomplete',
  }, 'addition');
  assert.ok(pending.pending_update);
  assert.equal(pending.items.data[0].quantity, 1);
  assert.equal(invoice(pending.latest_invoice).amount_paid, 0);
  assert.equal(paymentState(pending.latest_invoice).status, 'requires_action');
  report('addition_authentication_required', {
    invoice: invoice(pending.latest_invoice), payment: paymentState(pending.latest_invoice),
    expires_at: pending.pending_update.expires_at, quantity: 1,
  });
  const afterExpiry = new Date((pending.pending_update.expires_at + 120) * 1000)
    .toISOString().replace(/Z$/, '');
  await advance(afterExpiry);
  const expired = api('get', `/v1/subscriptions/${initial.id}`);
  assert.equal(expired.pending_update, null);
  assert.equal(expired.items.data[0].quantity, 1);
  assert.equal(invoice(pending.latest_invoice).status, 'void');
  assert.equal(api('get', `/v1/customers/${created.customer}`).balance, 0);
  report('uncompleted_addition_expired', { invoice: invoice(pending.latest_invoice), quantity: 1 });
  useCard(goodCard.id, 'renewal-card');
  await advance('2028-02-01T14:00:00');
  const renewed = api('get', `/v1/subscriptions/${initial.id}`);
  assert.equal(renewed.items.data[0].quantity, 1);
  assert.equal(invoice(renewed.latest_invoice).amount_paid, 299);
  const all = api('get', '/v1/invoices', { customer: created.customer, limit: 100 });
  assert.equal(all.has_more, false);
  assert.equal(all.data.length, 3);
  assert.equal(all.data.reduce((sum, row) => sum + row.amount_paid, 0), 598);
  api('delete', `/v1/subscriptions/${initial.id}`);
  report('passed', { ...created, total_paid_minor: 598, currency: 'eur',
    scope: 'Stripe authentication refusal, changed-card recovery and expiry; no browser 3DS completion or UOA integration' });
}

try { await verify(); } catch (error) {
  report('failed', { ...created, error: error instanceof Error ? error.message : 'Unknown error' });
  process.exitCode = 1;
} finally { evaluation.close(); }

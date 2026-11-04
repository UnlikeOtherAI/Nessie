import assert from 'node:assert/strict';
import { createStripeEvaluation, timestamp } from './billing-evals/stripe-sandbox.mjs';

// Opt-in provider verification, never a production billing implementation or CI task.
const account = process.argv[2];
const billingMode = process.argv[4] ?? 'classic';
const seatMinor = Number(process.argv[5] ?? 300);
const currency = process.argv[6] ?? 'eur';
if (!/^acct_[A-Za-z0-9]+$/.test(account ?? '') || process.argv[3] !== '--create-test-data') {
  console.error('Usage: node scripts/verify-stripe-seat-lifecycle.mjs acct_... --create-test-data [classic|flexible] [minor units] [eur|gbp|usd]');
  process.exit(2);
}
assert.ok(['classic', 'flexible'].includes(billingMode), 'Unknown billing mode');
const auditedAmounts = { eur: [299, 300], gbp: [299], usd: [399] };
assert.ok(auditedAmounts[currency]?.includes(seatMinor), 'Use an audited tariff amount and currency');
const halfAddition = seatMinor - Math.round(seatMinor / 2);
const quarterAddition = Math.round(seatMinor / 2) - Math.round(seatMinor / 4);
const tinyAddition = Math.round(2 * seatMinor / 31) - Math.round(seatMinor / 31);
const evaluation = createStripeEvaluation(account, 'seat-verification');
const { api, advance, invoice, report, created, run, version } = evaluation;

async function verify() {
  const clock = api('post', '/v1/test_helpers/test_clocks', {
    frozen_time: timestamp('2026-01-31T12:00:00'), name: run,
  }, 'clock');
  created.clock = clock.id;
  report('started', { account, mode: 'test', billingMode, seatMinor, currency, version, ...created });
  const product = api('post', '/v1/products', {
    name: `Nessie verification only - ${currency.toUpperCase()} ${(seatMinor / 100).toFixed(2)} seat`,
    'metadata[verification_run]': run,
  }, 'product');
  created.product = product.id;
  const price = api('post', '/v1/prices', {
    product: product.id, currency, unit_amount: seatMinor,
    'recurring[interval]': 'month', 'metadata[verification_run]': run,
  }, 'price');
  created.price = price.id;
  const card = api('post', '/v1/payment_methods', {
    type: 'card', 'card[token]': 'tok_visa',
  }, 'card');
  const customer = api('post', '/v1/customers', {
    name: 'Nessie isolated seat verification', test_clock: clock.id,
    payment_method: card.id, 'invoice_settings[default_payment_method]': card.id,
    'metadata[verification_run]': run,
  }, 'customer');
  created.customer = customer.id;
  const subscription = api('post', '/v1/subscriptions', {
    customer: customer.id, 'items[0][price]': price.id, 'items[0][quantity]': 1,
    'billing_mode[type]': billingMode,
    payment_behavior: 'error_if_incomplete', 'metadata[verification_run]': run,
  }, 'subscription');
  created.subscription = subscription.id;
  const item = subscription.items.data[0];
  const initial = invoice(subscription.latest_invoice);
  assert.equal(initial.currency, currency);
  assert.equal(initial.amount_paid, seatMinor);
  assert.equal(item.current_period_start, timestamp('2026-01-31T12:00:00'));
  assert.equal(item.current_period_end, timestamp('2026-02-28T12:00:00'));
  report('creator_paid', { ...created, invoice: initial });

  await advance('2026-02-14T12:00:00');
  const addition = {
    'items[0][id]': item.id, 'items[0][quantity]': 2,
    proration_behavior: 'always_invoice', payment_behavior: 'pending_if_incomplete',
  };
  const accepted = api('post', `/v1/subscriptions/${subscription.id}`, addition, 'acceptance');
  const replay = api('post', `/v1/subscriptions/${subscription.id}`, addition, 'acceptance');
  assert.equal(replay.latest_invoice, accepted.latest_invoice);
  assert.equal(invoice(accepted.latest_invoice).amount_paid, halfAddition);
  report('halfway_acceptance_paid', {
    invoice: invoice(accepted.latest_invoice), replay_uses_same_invoice: true,
  });

  await advance('2026-02-21T12:00:00');
  const removal = {
    'items[0][id]': item.id, 'items[0][quantity]': 1, proration_behavior: 'none',
  };
  const removed = api('post', `/v1/subscriptions/${subscription.id}`, removal, 'removal');
  assert.equal(removed.latest_invoice, accepted.latest_invoice);
  assert.equal(removed.items.data[0].quantity, 1);
  const replacement = api('post', `/v1/subscriptions/${subscription.id}`, addition, 'replacement');
  assert.equal(invoice(replacement.latest_invoice).amount_paid, quarterAddition);
  report('replacement_paid', {
    no_invoice_on_removal: true, invoice: invoice(replacement.latest_invoice),
  });
  api('post', `/v1/subscriptions/${subscription.id}`, removal, 'replacement-removal');
  const rejoin = api('post', `/v1/subscriptions/${subscription.id}`, addition, 'rejoin');
  assert.equal(invoice(rejoin.latest_invoice).amount_paid, quarterAddition);
  report('rejoin_paid', { invoice: invoice(rejoin.latest_invoice) });
  api('post', `/v1/subscriptions/${subscription.id}`, removal, 'rejoin-removal');

  await advance('2026-02-28T14:00:00');
  const renewal = api('get', `/v1/subscriptions/${subscription.id}`);
  const renewedItem = renewal.items.data[0];
  assert.equal(renewedItem.quantity, 1);
  assert.equal(renewedItem.current_period_end, timestamp('2026-03-31T12:00:00'));
  const renewalInvoice = invoice(renewal.latest_invoice);
  assert.equal(renewalInvoice.amount_paid, seatMinor);
  report('renewed', { invoice: renewalInvoice, next_period_end: renewedItem.current_period_end });

  const invoices = api('get', '/v1/invoices', { customer: customer.id, limit: 100 });
  assert.equal(invoices.has_more, false);
  assert.equal(invoices.data.length, 5);
  assert.ok(invoices.data.every((value) => value.total >= 0 && value.status === 'paid'));
  assert.equal(api('get', `/v1/customers/${customer.id}`).balance, 0);

  await advance('2026-03-16T00:00:00');
  const declinedCard = api('post', '/v1/payment_methods', {
    type: 'card', 'card[token]': 'tok_chargeCustomerFail',
  }, 'declined-card');
  api('post', `/v1/payment_methods/${declinedCard.id}/attach`, {
    customer: customer.id,
  }, 'attach-declined-card');
  api('post', `/v1/customers/${customer.id}`, {
    'invoice_settings[default_payment_method]': declinedCard.id,
  }, 'use-declined-card');
  const pending = api('post', `/v1/subscriptions/${subscription.id}`, addition, 'declined-acceptance');
  assert.ok(pending.pending_update, 'Unpaid addition must remain pending');
  assert.equal(pending.items.data[0].quantity, 1);
  const unpaid = invoice(pending.latest_invoice);
  assert.equal(unpaid.status, 'open');
  assert.equal(unpaid.amount_due, halfAddition);
  assert.equal(unpaid.amount_paid, 0);
  report('decline_held', { quantity: 1, invoice: unpaid });
  api('post', `/v1/customers/${customer.id}`, {
    'invoice_settings[default_payment_method]': card.id,
  }, 'restore-card');
  api('post', `/v1/invoices/${pending.latest_invoice}/pay`, {}, 'recover-payment');
  const recovered = api('get', `/v1/subscriptions/${subscription.id}`);
  assert.equal(recovered.pending_update, null);
  assert.equal(recovered.items.data[0].quantity, 2);
  assert.equal(invoice(pending.latest_invoice).amount_paid, halfAddition);
  report('decline_recovered', { quantity: 2, invoice: invoice(pending.latest_invoice) });
  api('post', `/v1/subscriptions/${subscription.id}`, removal, 'recovered-removal');

  // Stripe can invoice a tiny proration immediately but cannot collect below its
  // minimum charge. Verify the debit survives removal and is collected at renewal.
  await advance('2026-03-30T12:00:00');
  const tiny = api('post', `/v1/subscriptions/${subscription.id}`, addition, 'tiny-addition');
  const tinyInvoice = invoice(tiny.latest_invoice);
  // Classic mode rounds its debit and credit lines separately:
  // For EUR 3: round(600 / 31) - round(300 / 31) = 19 - 10 = 9 cents.
  assert.equal(tinyInvoice.total, tinyAddition);
  assert.equal(tinyInvoice.status, 'paid');
  assert.equal(tinyInvoice.amount_paid, 0);
  assert.equal(api('get', `/v1/customers/${customer.id}`).balance, tinyAddition);
  report('minimum_charge_carry', { invoice: tinyInvoice, debit_carried_minor: tinyAddition });
  api('post', `/v1/subscriptions/${subscription.id}`, removal, 'tiny-removal');
  await advance('2026-03-31T14:00:00');
  const final = api('get', `/v1/subscriptions/${subscription.id}`);
  assert.equal(final.items.data[0].quantity, 1);
  assert.equal(invoice(final.latest_invoice).amount_paid, seatMinor + tinyAddition);
  assert.equal(api('get', `/v1/customers/${customer.id}`).balance, 0);
  report('minimum_charge_collected', { invoice: invoice(final.latest_invoice) });
  const finalInvoices = api('get', '/v1/invoices', { customer: customer.id, limit: 100 });
  assert.equal(finalInvoices.has_more, false);
  assert.equal(finalInvoices.data.length, 8);
  // Renewal failure must retain its debt and recover the same invoice exactly once.
  api('post', `/v1/customers/${customer.id}`, {
    'invoice_settings[default_payment_method]': declinedCard.id,
  }, 'decline-renewal-card');
  await advance('2026-04-30T14:00:00');
  const overdue = api('get', `/v1/subscriptions/${subscription.id}`);
  const overdueInvoice = invoice(overdue.latest_invoice);
  assert.equal(overdue.status, 'past_due');
  assert.equal(overdueInvoice.status, 'open');
  assert.equal(overdueInvoice.amount_due, seatMinor);
  assert.equal(overdueInvoice.amount_paid, 0);
  report('renewal_declined', { invoice: overdueInvoice });
  api('post', `/v1/customers/${customer.id}`, {
    'invoice_settings[default_payment_method]': card.id,
  }, 'renewal-restore-card');
  const recoveredRenewal = api('post', `/v1/invoices/${overdue.latest_invoice}/pay`, {}, 'renewal-recovery');
  const renewalReplay = api('post', `/v1/invoices/${overdue.latest_invoice}/pay`, {}, 'renewal-recovery');
  assert.equal(renewalReplay.id, recoveredRenewal.id);
  assert.equal(invoice(overdue.latest_invoice).amount_paid, seatMinor);
  const active = api('get', `/v1/subscriptions/${subscription.id}`);
  assert.equal(active.status, 'active');
  assert.equal(active.items.data[0].current_period_end, timestamp('2026-05-31T12:00:00'));
  report('renewal_recovered', { invoice: invoice(overdue.latest_invoice), same_invoice_on_replay: true });

  const cancelled = api('delete', `/v1/subscriptions/${subscription.id}`, {
    prorate: false, invoice_now: false,
  }, 'cancellation');
  assert.equal(cancelled.status, 'canceled');
  await advance('2026-05-31T14:00:00');
  const afterCancellation = api('get', '/v1/invoices', { customer: customer.id, limit: 100 });
  assert.equal(afterCancellation.has_more, false);
  assert.equal(afterCancellation.data.length, 9);
  assert.ok(afterCancellation.data.every((value) => value.total >= 0 && value.status === 'paid'));
  assert.equal(api('get', `/v1/customers/${customer.id}`).balance, 0);
  report('cancellation_stopped_renewal', { invoice_count: 9 });
  const charges = api('get', '/v1/charges', { customer: customer.id, limit: 100 });
  assert.equal(charges.has_more, false);
  assert.ok(charges.data.every((charge) => charge.amount_refunded === 0));
  report('passed', {
    account, mode: 'test', billingMode, seatMinor, currency, ...created,
    invoice_totals_minor: afterCancellation.data.map((value) => value.total),
    constraint: 'Sub-minimum amounts carry to the next invoice; they are not charged immediately',
    customer_balance: 0, scope: 'Stripe primitives only; not Nessie or UOA integration',
  });
}

try { await verify(); } catch (error) {
  report('failed', { run, ...created, reason: error.message });
  process.exitCode = 1;
} finally { evaluation.close(); }

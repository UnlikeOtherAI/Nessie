import assert from 'node:assert/strict';

export async function verifyCancellation(evaluation) {
  const { api, advance, created, report } = evaluation;
  const subscription = api('get', `/v1/subscriptions/${created.subscription}`);
  const cancelled = subscription.status === 'canceled' ? subscription : api('delete',
    `/v1/subscriptions/${subscription.id}`, { prorate: false, invoice_now: false });
  assert.equal(cancelled.status, 'canceled');
  await advance('2026-05-31T14:00:00');
  const invoices = api('get', '/v1/invoices', { customer: created.customer, limit: 100 });
  assert.equal(invoices.has_more, false);
  assert.equal(invoices.data.length, 9);
  assert.ok(invoices.data.every((value) => value.total >= 0 && value.status === 'paid'));
  assert.equal(api('get', `/v1/customers/${created.customer}`).balance, 0);
  report('cancellation_stopped_renewal', { invoice_count: 9 });
  const charges = api('get', '/v1/charges', { customer: created.customer, limit: 100 });
  assert.equal(charges.has_more, false);
  assert.ok(charges.data.every((charge) => charge.amount_refunded === 0));
  return invoices.data;
}

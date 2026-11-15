// Run inside the UOA runtime with its own secret bindings. No customer data,
// credential values or raw Stripe errors enter the report.
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { join } = require('node:path');

async function run() {
  const expectedAccount = process.env.BILLING_AUDIT_EXPECTED_TEST_ACCOUNT;
  assert.match(expectedAccount ?? '', /^acct_[A-Za-z0-9]+$/);
  assert.ok(process.env.DATABASE_ADMIN_URL, 'UOA database connection required');
  const source = createRequire(join(process.env.UOA_API_ROOT ?? '/app/API', 'package.json'));
  const { PrismaClient } = source('@prisma/client');
  const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_ADMIN_URL } } });
  let snapshot;
  try {
    snapshot = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '5000'");
      const [settings] = await tx.$queryRawUnsafe('SHOW transaction_read_only');
      assert.equal(settings.transaction_read_only, 'on');
      const service = await tx.billingService.findUniqueOrThrow({ where: { identifier: 'nessie' },
        select: { id: true, active: true } });
      const where = { serviceId: service.id };
      const accounts = await tx.billingStripeAccount.findMany({ select: {
        stripeAccountId: true, livemode: true, _count: { select: { customers: true } },
      } });
      const columns = await tx.$queryRaw`SELECT column_name FROM information_schema.columns
        WHERE table_schema=current_schema() AND ((table_name='billing_tariffs' AND column_name='anniversary_seats')
          OR (table_name='billing_credit_top_up_offers' AND column_name='manual_purchase_enabled'))`;
      const published = columns.some(row => row.column_name === 'anniversary_seats');
      const manualOffers = columns.some(row => row.column_name === 'manual_purchase_enabled');
      const tariffs = await tx.billingTariff.findMany({ where, orderBy: [{ key: 'asc' }, { version: 'desc' }],
        select: { key: true, version: true, isDefault: true, currency: true, collectionMode: true,
          monthlyChargeBasis: true, monthlyAmountMinor: true, seatPolicy: true, seatChargeTiming: true,
          usagePaymentMode: true, mode: true, ...(published ? { anniversarySeats: true } : {}),
          stripePrices: { where: { account: { stripeAccountId: expectedAccount, livemode: false } },
            select: { stripeMonthlyPriceId: true } } } });
      const policies = await tx.billingCreditFundingPolicy.findMany({ where: { ...where, active: true },
        orderBy: { currency: 'asc' }, select: { currency: true, topUpEnabled: true,
          topUpOffers: { where: { active: true, ...(manualOffers ? { manualPurchaseEnabled: true } : {}) }, orderBy: { paymentAmountMinor: 'asc' },
            select: { paymentAmountMinor: true } } } });
      return { readOnly: true, service, accounts, tariffs, policies,
        assignments: await tx.billingTariffAssignment.count({ where }),
        subscriptions: await tx.billingStripeSubscription.count({ where }),
        seatContracts: await tx.billingSeatSubscription.count({ where }) };
    }, { isolationLevel: 'RepeatableRead', timeout: 30_000 });
  } finally { await db.$disconnect(); }
  const bound = snapshot.accounts.filter((row) => !row.livemode && row.stripeAccountId === expectedAccount);
  const blockers = [];
  let provider = { status: 'not_contacted' };
  const key = process.env.STRIPE_SECRET_KEY ?? '';
  if (bound.length !== 1) blockers.push('expected_test_account_not_bound');
  else if (!/^(sk|rk)_test_/.test(key)) blockers.push('test_server_key_required');
  else {
    const response = await fetch('https://api.stripe.com/v1/account', {
      headers: { Authorization: `Bearer ${key}` }, redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json();
    if (response.ok && data.id === expectedAccount) provider = { status: 'matched_test_account' };
    else {
      provider = { status: 'refused_or_mismatched', httpStatus: response.status,
        code: typeof data.error?.code === 'string' && /^[a-z_]+$/.test(data.error.code)
          ? data.error.code : 'unverified_account' };
      blockers.push('hosted_provider_unavailable');
    }
  }
  for (const currency of ['EUR', 'GBP', 'USD']) {
    const tariff = snapshot.tariffs.find(row => row.key === 'standard-' + currency.toLowerCase());
    const price = tariff?.stripePrices[0]?.stripeMonthlyPriceId;
    if (!tariff?.anniversarySeats || tariff.currency !== currency || tariff.collectionMode !== 'STRIPE' ||
      tariff.monthlyChargeBasis !== 'PER_SEAT' || tariff.seatPolicy !== 'AUTOMATIC' ||
      tariff.seatChargeTiming !== 'PRORATED' || tariff.usagePaymentMode !== 'PREPAID' || tariff.monthlyAmountMinor <= 0n || !price) {
      blockers.push('regional_seat_catalog_unpublished_' + currency);
    } else if (provider.status === 'matched_test_account') {
      const response = await fetch('https://api.stripe.com/v1/prices/' + encodeURIComponent(price), {
        headers: { Authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(10_000),
      });
      const remote = await response.json();
      if (!response.ok || remote.id !== price || remote.livemode !== false || !remote.active ||
        remote.currency !== currency.toLowerCase() || remote.unit_amount?.toString() !== tariff.monthlyAmountMinor.toString() ||
        remote.recurring?.interval !== 'month' || remote.recurring.interval_count !== 1 || remote.recurring.usage_type !== 'licensed') {
        blockers.push('regional_stripe_price_unverified_' + currency);
      }
    }
    const policy = snapshot.policies.find((row) => row.currency === currency && row.topUpEnabled);
    const amounts = (policy?.topUpOffers ?? []).map((row) => Number(row.paymentAmountMinor));
    if (![500, 1000, 2000, 10000, 50000].every((amount) => amounts.includes(amount))) {
      blockers.push(`missing_requested_top_ups_${currency}`);
    }
  }
  console.log('NESSIE_BILLING_READINESS ' + JSON.stringify({ observedAt: new Date().toISOString(),
    expectedAccount, provider, ...snapshot, blockers, configuration: blockers.length ? 'blocked' : 'checks_passed',
    hostedJourneys: 'not_exercised' }, (_, value) => typeof value === 'bigint' ? value.toString() : value));
}

run().catch((error) => {
  console.error('NESSIE_BILLING_READINESS_FAILED', error.name);
  process.exitCode = 1;
});

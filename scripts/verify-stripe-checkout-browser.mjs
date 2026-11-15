import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { createStripeEvaluation } from './billing-evals/stripe-sandbox.mjs';

// Manual real-provider browser evaluation. It does not call UOA or grant credits.
const [account, mode, target, resumeOutput, ...flags] = process.argv.slice(2);
assert.match(account ?? '', /^acct_[A-Za-z0-9]+$/);
assert.ok(['--create-test-data', '--resume-test-data'].includes(mode),
  'Pass acct_... --create-test-data NEW_OUTPUT or --resume-test-data MANIFEST NEW_OUTPUT');
const output = mode === '--create-test-data' ? target : resumeOutput;
const options = mode === '--create-test-data' ? [resumeOutput, ...flags] : flags;
const inspect = options.includes('--inspect');
const currency = options.find((flag) => flag?.startsWith('--currency='))?.slice(11) ?? 'eur';
const amount = Number(options.find((flag) => flag?.startsWith('--amount='))?.slice(9) ?? 5) * 100;
assert.ok(['eur', 'gbp', 'usd'].includes(currency), 'Use a configured purchase currency');
assert.ok([500, 1000, 2000, 10000, 50000].includes(amount), 'Use a requested top-up denomination');
assert.ok(!options.includes('--authenticate') || !options.includes('--decline-first'), 'Select one card scenario');
assert.ok(output && isAbsolute(output), 'A new absolute evidence directory is required');
await mkdir(dirname(output), { recursive: true });
await mkdir(output);
process.env.NESSIE_BILLING_EVAL_OUTPUT = join(output, 'events.jsonl');
const evaluation = createStripeEvaluation(account, 'checkout-browser');
const { api, report, created, run } = evaluation;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'admin/package.json'));
const { chromium } = require('playwright-core');
let browser;
let page;
let stage = 'preparation';
let manifest;
try {
  if (mode === '--resume-test-data') {
    manifest = JSON.parse(await readFile(target, 'utf8'));
    assert.equal(manifest.account, account);
    assert.match(manifest.fixtureRun, /^nessie-checkout-browser-/);
    Object.assign(created, manifest.created);
  } else {
    created.customer = api('post', '/v1/customers', {
      name: 'Nessie browser payment evaluation', 'metadata[verification_run]': run,
    }, 'customer').id;
    created.checkout = api('post', '/v1/checkout/sessions', {
      mode: 'payment', customer: created.customer, 'payment_method_types[0]': 'card',
      billing_address_collection: 'required',
      'line_items[0][price_data][currency]': currency, 'line_items[0][price_data][unit_amount]': amount,
      'line_items[0][price_data][product_data][name]': 'Nessie credit purchase evaluation only',
      'line_items[0][quantity]': 1, 'payment_intent_data[setup_future_usage]': 'off_session',
      'payment_intent_data[metadata][verification_run]': run, 'metadata[verification_run]': run,
      success_url: 'https://example.com/?nessie_billing_eval=success',
      cancel_url: 'https://example.com/?nessie_billing_eval=cancelled',
    }, 'checkout').id;
    manifest = { account, fixtureRun: run, created, currency, amount,
      scenario: options.includes('--decline-first') ? 'decline-recovery'
        : options.includes('--authenticate') ? 'authentication' : 'successful-payment' };
  }
  await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const customer = api('get', `/v1/customers/${created.customer}`);
  const session = api('get', `/v1/checkout/sessions/${created.checkout}`);
  assert.equal(customer.metadata.verification_run, manifest.fixtureRun);
  assert.equal(session.metadata.verification_run, manifest.fixtureRun);
  assert.equal(session.customer, created.customer);
  assert.equal(session.currency, manifest.currency);
  assert.equal(session.amount_total, manifest.amount);
  report('fixture_verified', { ...manifest, status: session.status });
  assert.equal(session.status, 'open', 'Resume requires the same uncompleted Checkout');
  assert.equal(new URL(session.url).hostname, 'checkout.stripe.com');
  stage = 'browser-launch';
  browser = await chromium.launch({ headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  const context = await browser.newContext({ viewport: { width: 1280, height: 960 }, locale: 'en-GB' });
  page = await context.newPage();
  page.setDefaultTimeout(30_000);
  stage = 'checkout-page';
  await page.goto(session.url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.locator('input').first().waitFor();
  const controls = await page.locator('input, select, button').evaluateAll((elements) => elements.map((element) => ({
    tag: element.tagName, id: element.id, name: element.getAttribute('name'), type: element.getAttribute('type'),
    label: element.getAttribute('aria-label'), placeholder: element.getAttribute('placeholder'),
    text: element.tagName === 'BUTTON' ? element.textContent?.trim() : undefined,
  })));
  await writeFile(join(output, 'controls.json'), JSON.stringify(controls, null, 2));
  await page.screenshot({ path: join(output, 'checkout.png'), fullPage: true });
  report('checkout_visible', { controls: controls.length, inspectionOnly: inspect });
  if (inspect) {
    report('inspection_complete', { paid: false });
  } else {
    stage = 'contact-entry';
    const declineFirst = manifest.scenario === 'decline-recovery';
    const authenticate = manifest.scenario === 'authentication';
    const email = 'nessie-billing-eval@example.com';
    if (await page.locator('#email').count()) await page.locator('#email').fill(email);
    else await page.getByText(email, { exact: true }).waitFor();
    stage = 'card-entry';
    await page.locator('#cardNumber').fill(declineFirst ? '4000000000000002'
      : authenticate ? '4000002500003155' : '4242424242424242');
    await page.locator('#cardExpiry').fill('1235');
    await page.locator('#cardCvc').fill('123');
    await page.locator('#billingName').fill('Nessie Billing Evaluation');
    stage = 'billing-address';
    await page.locator('#billingCountry').selectOption('GB');
    await page.getByRole('button', { name: 'Enter address manually', exact: true }).click();
    await page.locator('#billingAddressLine1').fill('1 Payment Test Road');
    await page.locator('#billingLocality').fill('London');
    await page.locator('#billingPostalCode').fill('SW1A 1AA');
    assert.equal(await page.locator('#enableStripePass').isChecked(), false);
    assert.match(await page.locator('body').innerText(), /this payment and future payments/);
    await page.screenshot({ path: join(output, 'ready-to-pay.png'), fullPage: true,
      mask: [page.locator('#cardNumber'), page.locator('#cardCvc')] });
    if (declineFirst) {
      stage = 'decline';
      await page.locator('button[type="submit"]').click();
      await page.getByText(/Your (?:credit )?card (?:was|has been) declined/).waitFor();
      const pending = api('get', `/v1/checkout/sessions/${created.checkout}`);
      assert.equal(pending.status, 'open');
      assert.equal(pending.payment_status, 'unpaid');
      const attempts = api('get', '/v1/payment_intents', { customer: created.customer, limit: 100 });
      assert.equal(attempts.has_more, false);
      assert.equal(attempts.data.length, 1);
      assert.equal(attempts.data[0].status, 'requires_payment_method');
      assert.equal(attempts.data[0].amount_received, 0);
      assert.equal(attempts.data[0].metadata.verification_run, manifest.fixtureRun);
      await page.screenshot({ path: join(output, 'declined.png'), fullPage: true,
        mask: [page.locator('#cardNumber'), page.locator('#cardCvc')] });
      report('declined', { checkout: created.checkout, paymentIntent: attempts.data[0].id, amountPaid: 0 });
      await page.locator('#cardNumber').fill('4242424242424242');
      await page.locator('#cardExpiry').fill('1235');
      await page.locator('#cardCvc').fill('123');
    }
    stage = 'payment-submit';
    await page.locator('button[type="submit"]').click();
    if (authenticate) {
      stage = 'authentication';
      let challenge;
      const deadline = Date.now() + 30_000;
      do {
        for (const frame of page.frames()) {
          if (await frame.getByRole('button', { name: 'Complete', exact: true }).count()) challenge = frame;
        }
        if (!challenge) await setTimeout(250);
      } while (!challenge && Date.now() < deadline);
      await writeFile(join(output, 'authentication-controls.json'), JSON.stringify(await Promise.all(
        page.frames().map(async (frame) => ({ origin: new URL(frame.url() || 'about:blank').origin,
          buttons: await frame.getByRole('button').allTextContents() }))), null, 2));
      await page.screenshot({ path: join(output, 'authentication.png'), fullPage: true });
      assert.ok(challenge, 'The Stripe test authentication challenge must be visible');
      const attempts = api('get', '/v1/payment_intents', { customer: created.customer, limit: 100 });
      assert.equal(attempts.data.length, 1);
      assert.equal(attempts.data[0].status, 'requires_action');
      assert.equal(attempts.data[0].amount_received, 0);
      report('authentication_required', { paymentIntent: attempts.data[0].id, amountPaid: 0 });
      await challenge.getByRole('button', { name: 'Complete', exact: true }).click();
    }
    await page.waitForURL('https://example.com/?nessie_billing_eval=success', { timeout: 60_000 });
    report('browser_returned', { destination: 'example.com', outcome: 'success' });
    stage = 'payment-proof';
    let paid;
    const deadline = Date.now() + 60_000;
    do {
      paid = api('get', `/v1/checkout/sessions/${created.checkout}`);
      if (paid.status === 'complete' && paid.payment_status === 'paid') break;
      await setTimeout(1_000);
    } while (Date.now() < deadline);
    assert.equal(paid.status, 'complete');
    assert.equal(paid.payment_status, 'paid');
    assert.equal(paid.amount_total, manifest.amount);
    const intent = api('get', `/v1/payment_intents/${paid.payment_intent}`);
    assert.equal(intent.customer, created.customer);
    assert.equal(intent.status, 'succeeded');
    assert.equal(intent.amount_received, manifest.amount);
    assert.equal(intent.currency, manifest.currency);
    assert.equal(intent.setup_future_usage, 'off_session');
    const method = api('get', `/v1/payment_methods/${intent.payment_method}`);
    assert.equal(method.customer, created.customer, 'The paid card must remain attached for future payments');
    assert.equal(method.type, 'card');
    assert.equal(method.card.last4, authenticate ? '3155' : '4242');
    const charges = api('get', '/v1/charges', { customer: created.customer, limit: 100 });
    assert.equal(charges.has_more, false);
    const collected = charges.data.filter((charge) => charge.paid);
    const refused = charges.data.filter((charge) => !charge.paid);
    assert.equal(collected.length, 1);
    assert.equal(collected[0].amount, manifest.amount);
    assert.equal(collected[0].amount_refunded, 0);
    if (authenticate) {
      assert.equal(collected[0].payment_method_details.card.three_d_secure.result, 'authenticated');
    }
    assert.equal(refused.length > 0, declineFirst);
    report('completed', { customer: created.customer, checkout: created.checkout,
      paymentIntent: intent.id, paymentMethod: method.id, charge: collected[0].id, refusedAttempts: refused.length,
      currency: intent.currency, amountPaid: intent.amount_received, savedCard: true,
      automaticReloadConsent: 'not_created', uoaCreditsGranted: false });
  }
} catch (error) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: join(output, 'failure.png'), fullPage: true }).catch(() => {});
  }
  report('failed', { stage, created, errorType: error?.name,
    reason: 'Verification failed; fixture retained. No raw provider secrets logged.' });
  process.exitCode = 1;
} finally {
  await browser?.close();
  evaluation.close();
}

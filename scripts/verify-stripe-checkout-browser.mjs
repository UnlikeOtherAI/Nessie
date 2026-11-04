import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStripeEvaluation } from './billing-evals/stripe-sandbox.mjs';

// Manual real-provider browser evaluation. It does not call UOA or grant credits.
const [account, mode, target, resumeOutput, ...flags] = process.argv.slice(2);
assert.match(account ?? '', /^acct_[A-Za-z0-9]+$/);
assert.ok(['--create-test-data', '--resume-test-data'].includes(mode),
  'Pass acct_... --create-test-data NEW_OUTPUT or --resume-test-data MANIFEST NEW_OUTPUT');
const output = mode === '--create-test-data' ? target : resumeOutput;
const inspect = (mode === '--create-test-data' ? [resumeOutput, ...flags] : flags).includes('--inspect');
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
      'line_items[0][price_data][currency]': 'eur', 'line_items[0][price_data][unit_amount]': 500,
      'line_items[0][price_data][product_data][name]': 'Nessie credit purchase evaluation only',
      'line_items[0][quantity]': 1, 'payment_intent_data[setup_future_usage]': 'off_session',
      'payment_intent_data[metadata][verification_run]': run, 'metadata[verification_run]': run,
      success_url: 'https://example.com/?nessie_billing_eval=success',
      cancel_url: 'https://example.com/?nessie_billing_eval=cancelled',
    }, 'checkout').id;
    manifest = { account, fixtureRun: run, created, currency: 'eur', amount: 500 };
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
  if (!inspect) throw new Error('Payment interaction has not yet been implemented');
  report('inspection_complete', { paid: false });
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

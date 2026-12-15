import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { openSync, writeSync, closeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

// Manual provider eval transport. Never load server credentials or select live mode.
export function createStripeEvaluation(account, suite) {
  assert.match(account ?? '', /^acct_[A-Za-z0-9]+$/, 'An explicit sandbox account is required');
  const cli = process.env.STRIPE_CLI_PATH || 'stripe';
  const env = { ...process.env };
  delete env.STRIPE_API_KEY;
  const version = '2026-06-24.dahlia';
  const run = `nessie-${suite}-${randomUUID()}`;
  const created = {};
  // Exclusive creation preserves earlier evidence, including failed runs.
  const output = process.env.NESSIE_BILLING_EVAL_OUTPUT;
  const fd = output ? openSync(output, 'wx', 0o600) : undefined;
  function report(step, values = {}) {
    const line = JSON.stringify({ recordedAt: new Date().toISOString(), suite, run, step, ...values });
    console.log(line);
    if (fd !== undefined) writeSync(fd, `${line}\n`);
  }
  function command(args) {
    let output;
    try {
      output = execFileSync(cli, args, {
        env, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      });
    } catch {
      // Raw errors can contain payment client secrets; retain only the operation.
      throw new Error(`Stripe CLI failed: ${args[0]} ${args[1] ?? ''}`);
    }
    let result;
    try { result = JSON.parse(output); } catch { throw new Error('Stripe returned invalid JSON'); }
    if (result.error) {
      throw new Error(`Stripe refused request: ${result.error.type}/${result.error.code ?? 'unspecified'}`);
    }
    return result;
  }
  function api(method, path, data = {}, key) {
    const identity = command(['whoami', '--format', 'json']);
    assert.equal(identity.account_id, account, 'Unexpected Stripe account');
    assert.equal(identity.mode, 'test', 'This verification requires sandbox mode');
    const args = [method, path, '--stripe-version', version];
    if (method === 'delete') args.push('--confirm');
    for (const [name, value] of Object.entries(data)) args.push('-d', `${name}=${value}`);
    // Stripe only accepts useful idempotency keys on POST. The CLI prints a
    // non-JSON warning for DELETE keys even after a successful cancellation.
    if (key && method === 'post') args.push('--idempotency', `${run}-${key}`);
    const result = command(args);
    assert.notEqual(result.livemode, true, 'Unexpected live-mode response');
    return result;
  }
  async function advance(date) {
    api('post', `/v1/test_helpers/test_clocks/${created.clock}/advance`, {
      frozen_time: timestamp(date),
    });
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      const clock = api('get', `/v1/test_helpers/test_clocks/${created.clock}`);
      if (clock.status === 'ready') return;
      assert.equal(clock.status, 'advancing', 'Unexpected test-clock state');
      await setTimeout(1_000);
    }
    throw new Error('Test clock did not become ready; retain it for inspection');
  }
  function invoice(id) {
    const value = api('get', `/v1/invoices/${id}`);
    return Object.fromEntries([
      'id', 'status', 'amount_due', 'amount_paid', 'total', 'currency', 'billing_reason',
    ].map((key) => [key, value[key]]));
  }
  return { api, advance, invoice, report, created, run, version,
    close: () => { if (fd !== undefined) closeSync(fd); } };
}

export const timestamp = (date) => Date.parse(`${date}Z`) / 1000;

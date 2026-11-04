import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Manual sequential provider evaluation, not a catalog provisioner or CI task.
const [account, consent, output] = process.argv.slice(2);
assert.ok(/^acct_[A-Za-z0-9]+$/.test(account ?? '') && consent === '--create-test-data'
  && output && path.isAbsolute(output), 'Pass acct_... --create-test-data NEW_ABSOLUTE_DIRECTORY');
mkdirSync(output);
const root = fileURLToPath(new URL('..', import.meta.url));
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim().length > 0;
const results = [];
for (const currency of ['eur', 'gbp', 'usd']) {
  for (const amount of [5, 10, 20, 100, 500]) {
    const directory = path.join(output, `${currency}-${amount}`);
    const result = spawnSync(process.execPath, [
      fileURLToPath(new URL('./verify-stripe-checkout-browser.mjs', import.meta.url)),
      account, consent, directory, `--currency=${currency}`, `--amount=${amount}`,
    ], { stdio: 'inherit', windowsHide: true, env: process.env });
    let proof;
    try {
      proof = readFileSync(path.join(directory, 'events.jsonl'), 'utf8').trim().split('\n')
        .map((line) => JSON.parse(line)).find((entry) => entry.step === 'completed');
    } catch { /* A missing report is a failure, never a skipped case. */ }
    const passed = result.status === 0 && proof?.currency === currency && proof?.amountPaid === amount * 100;
    results.push({ currency, amountMinor: amount * 100, exitCode: result.status,
      status: passed ? 'passed' : 'failed', ...(proof ? { customer: proof.customer,
        checkout: proof.checkout, paymentIntent: proof.paymentIntent, charge: proof.charge } : {}) });
    writeFileSync(path.join(output, 'summary.json'), JSON.stringify({ account, mode: 'test', revision, dirty,
      scope: 'Real Stripe browser payments only; not UOA credits, FX, invoices or catalog activation', results }, null, 2));
    console.log(JSON.stringify({ suite: 'top-up-matrix', completed: results.length, expected: 15,
      currency, amountMinor: amount * 100, status: passed ? 'passed' : 'failed' }));
    // A failed checkout is retained for diagnosis and explicit same-fixture recovery.
    // Do not generate more payments after an unexpected browser/provider failure.
    if (!passed) process.exit(1);
  }
}

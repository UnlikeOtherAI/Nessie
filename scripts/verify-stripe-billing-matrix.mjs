import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const [account, consent, outputArg] = process.argv.slice(2);
assert.ok(/^acct_[A-Za-z0-9]+$/.test(account ?? '') && consent === '--create-test-data' && outputArg,
  'Usage: node scripts/verify-stripe-billing-matrix.mjs acct_... --create-test-data NEW_OUTPUT_DIRECTORY');
const output = path.resolve(outputArg);
mkdirSync(output);
const results = [];
for (const [currency, minor] of [['eur', 299], ['gbp', 299], ['usd', 399]]) {
  const result = spawnSync(process.execPath, [
    fileURLToPath(new URL('./verify-stripe-seat-lifecycle.mjs', import.meta.url)),
    account, consent, 'classic', String(minor), currency,
  ], { stdio: 'inherit', windowsHide: true,
    env: { ...process.env, NESSIE_BILLING_EVAL_OUTPUT: path.join(output, `${currency}.jsonl`) } });
  results.push({ currency, seatMinor: minor, exitCode: result.status,
    signal: result.signal, status: result.status === 0 ? 'passed' : 'failed' });
  writeFileSync(path.join(output, 'summary.json'), JSON.stringify({ account, mode: 'test',
    scope: 'Stripe primitives only; not Nessie or UOA integration', results }, null, 2));
}
process.exitCode = results.every((result) => result.status === 'passed') ? 0 : 1;

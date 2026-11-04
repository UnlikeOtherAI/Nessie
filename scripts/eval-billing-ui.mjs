import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { openSync, closeSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Manual, headless evaluation only. HTTP/provider doubles are owned by each
// existing journey; no Stripe payment or UOA membership change is made.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2];
assert.ok(target && isAbsolute(target), 'Pass a new absolute evidence directory outside the worktree');
const distance = relative(root, target);
assert.ok(distance === '..' || distance.startsWith(`..${sep}`) || isAbsolute(distance),
  'Evidence must survive worktree cleanup');
await mkdir(dirname(target), { recursive: true });
await mkdir(target); // Never overwrite earlier results.
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const available = [
  ['recovery', 'billing-recovery/run.mjs'],
  ['invoices', 'billing-invoices/run.mjs'],
  ['budget-admission', 'billing-budget-admission/run.mjs'],
  ['privacy', 'billing-privacy/run.mjs'],
  ['region', 'billing-region/run.mjs'],
  ['organisation-creation', 'billing-region/create-organisation.mjs'],
  ['credit-offers', 'billing-region/credits.mjs'],
  ['attention', 'billing-attention/run.mjs'],
  ['app-store-purchases', 'app-store-purchases/run.mjs'],
];
const selected = process.argv.slice(3);
assert.ok(selected.every((name) => available.some(([candidate]) => candidate === name)), 'Unknown suite name');
const suites = selected.length ? available.filter(([name]) => selected.includes(name)) : available;
const manifest = { revision: git('rev-parse', 'HEAD'), dirty: Boolean(git('status', '--porcelain')),
  startedAt: new Date().toISOString(), scope: 'Real web UI with synthetic HTTP boundaries',
  headless: true, suites: suites.map(([name, entry]) => ({ name, entry })) };
await writeFile(resolve(target, 'manifest.json'), JSON.stringify(manifest, null, 2));
const results = [];
for (const [name, entry] of suites) {
  const output = resolve(target, name);
  await mkdir(output);
  const fd = openSync(resolve(output, 'runner.log'), 'wx');
  const startedAt = new Date().toISOString();
  console.log(JSON.stringify({ suite: name, status: 'running', startedAt }));
  let exitCode;
  try {
    exitCode = await new Promise((done, reject) => {
      const child = spawn(process.execPath, [resolve(root, 'admin/e2e', entry)], {
        cwd: resolve(root, 'admin'), windowsHide: true, stdio: ['ignore', fd, fd],
        env: { ...process.env, NAV_E2E_HEADED: '0', NAV_E2E_ADMIN_MODE: 'dev',
          BILLING_E2E_ARTIFACTS_DIR: output, NESSIE_BILLING_INVOICE_PROOF_DIR: output,
          NESSIE_BILLING_BUDGET_PROOF_DIR: output, NESSIE_BILLING_PRIVACY_PROOF_DIR: output,
          NESSIE_BILLING_REGION_PROOF_DIR: output, NESSIE_APP_STORE_PURCHASES_PROOF_DIR: output },
      });
      child.once('error', reject);
      child.once('close', (code) => done(code));
    });
  } finally { closeSync(fd); }
  const result = { name, startedAt, completedAt: new Date().toISOString(),
    exitCode, status: exitCode === 0 ? 'passed' : 'failed' };
  results.push(result);
  console.log(JSON.stringify(result));
  await writeFile(resolve(target, 'summary.json'), JSON.stringify({ ...manifest, results }, null, 2));
}
process.exitCode = results.every((result) => result.status === 'passed') ? 0 : 1;

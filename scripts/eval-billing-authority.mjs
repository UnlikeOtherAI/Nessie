import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// Exercises UOA's own financial implementation; Nessie never copies its rating logic.
const [rootArg, outputArg, kind = 'integration'] = process.argv.slice(2);
assert.ok(rootArg && outputArg && ['unit', 'integration'].includes(kind),
  'Usage: node scripts/eval-billing-authority.mjs UOA_WORKTREE NEW_OUTPUT_DIRECTORY [unit|integration]');
const root = path.resolve(rootArg);
const output = path.resolve(outputArg);
const database = new URL(process.env.DATABASE_URL ?? 'https://missing.invalid');
assert.ok(['postgresql:', 'postgres:'].includes(database.protocol), 'DATABASE_URL is required');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(database.hostname), 'Use an isolated local evaluation database');
assert.match(database.pathname, /billing_(?:audit|eval)/, 'Database name must contain billing_audit or billing_eval');
const apiRoot = path.join(root, 'API');
const pkg = JSON.parse(readFileSync(path.join(apiRoot, 'package.json'), 'utf8'));
assert.equal(pkg.name, '@uoa/api', 'Expected a UOA worktree');
const requireFromApi = createRequire(path.join(apiRoot, 'package.json'));
const vitest = path.join(path.dirname(requireFromApi.resolve('vitest/package.json')), 'vitest.mjs');
const files = readdirSync(path.join(apiRoot, 'tests', kind))
  .filter((name) => name.startsWith('billing-') && name.endsWith('.test.ts'))
  .sort().map((name) => `tests/${kind}/${name}`);
assert.ok(files.length > 0, 'No billing evaluation files found');
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {
  cwd: root, encoding: 'utf8',
}).trim().length > 0;
// Do not overwrite failed-run evidence. Every invocation gets its own directory.
mkdirSync(output);
const startedAt = new Date().toISOString();
writeFileSync(path.join(output, 'manifest.json'), JSON.stringify({
  revision, dirty, kind, startedAt, files,
  database: { host: database.hostname, port: database.port, name: database.pathname.slice(1) },
  scope: 'UOA implementation and PostgreSQL; external Stripe and Ledger calls may be fixture doubles',
}, null, 2));
console.log(JSON.stringify({ step: 'started', revision, dirty, kind, files: files.length, output }));
const result = spawnSync(process.execPath, [vitest, 'run', ...files,
  '--maxWorkers=1', '--reporter=default', '--reporter=json',
  `--outputFile=${path.join(output, 'vitest.json')}`], {
  cwd: apiRoot, env: { ...process.env, BILLING_FUNDING_DATABASE_TESTS: 'true' },
  stdio: 'inherit', windowsHide: true,
});
let report;
try { report = JSON.parse(readFileSync(path.join(output, 'vitest.json'), 'utf8')); } catch {
  writeFileSync(path.join(output, 'summary.json'), JSON.stringify({ revision, startedAt,
    completedAt: new Date().toISOString(), status: 'failed', reason: 'Missing or invalid test report',
    exitCode: result.status, signal: result.signal }, null, 2));
  throw new Error('Evaluation did not produce a complete report');
}
const cases = report.testResults.flatMap((file) => file.assertionResults.map((test) => ({
  file: path.relative(root, file.name).replaceAll('\\', '/'), name: test.fullName,
  status: test.status, durationMs: test.duration,
})));
const skipped = cases.filter((test) => test.status !== 'passed' && test.status !== 'failed');
const passed = result.status === 0 && report.success === true && skipped.length === 0
  && report.testResults.length === files.length && cases.length > 0;
const summary = { revision, dirty, startedAt, completedAt: new Date().toISOString(),
  status: passed ? 'passed' : 'failed', exitCode: result.status,
  expectedFiles: files.length, reportedFiles: report.testResults.length,
  passed: cases.filter((test) => test.status === 'passed').length,
  failed: cases.filter((test) => test.status === 'failed').length,
  skipped: skipped.length, cases };
writeFileSync(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ ...summary, cases: undefined }));
process.exitCode = passed ? 0 : 1;

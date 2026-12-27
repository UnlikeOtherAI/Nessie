import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLocalTestPlan } from './run-local-tests.mjs';

const plan = (files) => buildLocalTestPlan({ files, allowNoDb: true, dryRun: true }).phase2.steps;

test('Computer and source tests prepare the pinned archive once after cached builds', () => {
  for (const files of [['executor'], ['executor/packages/t3-session-source/input.mjs'],
    ['executor', 'executor/packages/t3-session-source/input.mjs']]) {
    const steps = plan(files);
    const inputs = steps.filter(step => step.kind === 'test-input');
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0].command, 'pnpm --filter @nessie/t3-session-source run prepare:engine');
    const tests = steps.filter(step => step.kind === 'package-test' &&
      ['@nessie/executor', '@nessie/t3-session-source'].includes(step.package));
    assert.ok(tests.length > 0);
    assert.ok(tests.every(step => steps.indexOf(step) > steps.indexOf(inputs[0])));
  }
});

test('an unrelated suite does not prepare Computer inputs', () => {
  const steps = plan(['api/src/routes/finance.ts']);
  assert.ok(steps.some(step => step.id === 'api:finance'));
  assert.ok(!steps.some(step => step.kind === 'test-input'));
});

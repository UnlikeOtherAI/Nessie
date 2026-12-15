// Nessie's transitional Desktop release still distributes its pinned companion.
// Publication policy belongs to that workflow's repository; portable signing
// and packaging checks belong to the public executor repository.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const workflow = await readFile(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');

test('Nessie publication waits for its signed and notarized executor companion', () => {
  assert.ok(workflow.includes('build-dmg.mjs --require-signed'));
  assert.equal(workflow.includes('UNSIGNED-DEVELOPMENT-DO-NOT-INSTALL'), false);
  const needs = /\n  publish:[\s\S]*?\n    needs: \[([^\]]+)\]/.exec(workflow);
  assert.ok(needs, 'the publish job must declare its needs');
  assert.ok(needs[1].split(',').map(name => name.trim()).includes('macos-executor-menubar'));
});

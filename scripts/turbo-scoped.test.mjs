import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { turboArgs } from './turbo-scoped.mjs';

const ROOT_SCRIPTS = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;
const SCOPED = ['lint', 'typecheck', 'build', 'test'];

test('an unset, empty or blank scope adds nothing', () => {
  for (const scope of [undefined, '', '  ', '\t\n']) {
    assert.deepEqual(turboArgs(['lint'], scope), ['run', 'lint'], JSON.stringify(scope));
  }
});

test('the scope is split on whitespace and follows the caller arguments', () => {
  assert.deepEqual(turboArgs(['test', '--continue'], '--affected'), ['run', 'test', '--continue', '--affected']);
  assert.deepEqual(
    turboArgs(['typecheck', '--only', '--filter=!@nessie/cli'], ' --concurrency=2  --affected '),
    ['run', 'typecheck', '--only', '--filter=!@nessie/cli', '--concurrency=2', '--affected'],
  );
});

test('the scope stays with Turbo, ahead of arguments passed through to the tasks', () => {
  assert.deepEqual(
    turboArgs(['test', '--', '--test-name-pattern=x'], '--affected'),
    ['run', 'test', '--affected', '--', '--test-name-pattern=x'],
  );
});

test('no root script relies on the shell to expand a variable', () => {
  // pnpm runs scripts through cmd.exe on Windows, which passes `$NAME` on
  // literally; that is how `$TURBO_SCOPE` became a Turbo task name there.
  for (const [name, script] of Object.entries(ROOT_SCRIPTS)) {
    assert.doesNotMatch(script, /\$\{?[A-Za-z_]/, `root script "${name}"`);
  }
});

/**
 * A copy of the wrapper next to a Turbo stub that prints the argv it was given,
 * so a real child can be run through the platform's own script shell.
 */
function stubTree(t) {
  const root = mkdtempSync(join(tmpdir(), 'turbo-scoped-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  copyFileSync(fileURLToPath(new URL('./turbo-scoped.mjs', import.meta.url)), join(root, 'scripts/turbo-scoped.mjs'));
  mkdirSync(join(root, 'node_modules/turbo/bin'), { recursive: true });
  writeFileSync(
    join(root, 'node_modules/turbo/bin/turbo'),
    'process.stdout.write(JSON.stringify(process.argv.slice(2)));\n'
      + 'process.exit(Number(process.env.TURBO_STUB_EXIT || 0));\n',
  );
  return root;
}

function childEnv(scope, extra = {}) {
  const env = { ...process.env, ...extra };
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === 'TURBO_SCOPE') delete env[key];
  }
  if (scope !== undefined) env.TURBO_SCOPE = scope;
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  env[pathKey] = [dirname(process.execPath), env[pathKey] ?? ''].join(delimiter);
  return env;
}

test('each scoped root script hands Turbo the same argv through the host shell', (t) => {
  const root = stubTree(t);
  for (const name of SCOPED) {
    const segments = ROOT_SCRIPTS[name].split('&&').map((part) => part.trim())
      .filter((part) => part.includes('turbo-scoped.mjs'));
    assert.equal(segments.length, 1, `root script "${name}" runs Turbo through scripts/turbo-scoped.mjs once`);
    const [segment] = segments;
    assert.doesNotMatch(segment, /["'%^]/, `"${name}" is split on whitespace below, so it cannot quote or escape`);
    const [, wrapper, ...args] = segment.split(/\s+/);
    assert.equal(wrapper, 'scripts/turbo-scoped.mjs');

    for (const scope of [undefined, '--affected', '--concurrency=2']) {
      // shell: true is cmd.exe on Windows and /bin/sh elsewhere, as for pnpm.
      const child = spawnSync(segment, { cwd: root, env: childEnv(scope), shell: true, encoding: 'utf8' });
      assert.equal(child.status, 0, `${name} with TURBO_SCOPE=${scope}: ${child.stderr}`);
      assert.deepEqual(
        JSON.parse(child.stdout),
        ['run', ...args, ...(scope ? [scope] : [])],
        `${name} with TURBO_SCOPE=${scope}`,
      );
    }
  }
});

test("Turbo's exit status is the wrapper's", (t) => {
  const root = stubTree(t);
  const wrapper = join(root, 'scripts/turbo-scoped.mjs');
  const failed = spawnSync(process.execPath, [wrapper, 'lint'], { env: childEnv(undefined, { TURBO_STUB_EXIT: '3' }) });
  assert.equal(failed.status, 3);
  const bare = spawnSync(process.execPath, [wrapper], { env: childEnv(undefined), encoding: 'utf8' });
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /Usage/);
});


test('compile subprocesses receive the bounded budget while ordinary tasks retain theirs', (t) => {
  const root = stubTree(t);
  writeFileSync(join(root, 'node_modules/turbo/bin/turbo'),
    'process.stdout.write(process.env.TURBO_CONCURRENCY ?? "unset");');
  const wrapper = join(root, 'scripts/turbo-scoped.mjs');
  for (const [task, requested, expected] of [['build', '4', '2'], ['typecheck', '1', '1'], ['lint', '4', '4']]) {
    const result = spawnSync(process.execPath, [wrapper, task], {
      encoding: 'utf8', env: childEnv(undefined, { TURBO_CONCURRENCY: requested }),
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, expected);
  }
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { REPO_LINT_TASKS, buildRepoLintEnv, repoLintTurboArgs } from './lint-repo-gates.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const STANDARD_INPUT_EXCLUDES = [
  '!**/node_modules/**',
  '!**/dist/**',
  '!**/.artifacts/**',
  '!**/.turbo/**',
];

/** Strip JSONC line and block comments while preserving string literals. */
function stripJsonComments(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function cleanEnv(overrides = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    const upper = key.toUpperCase();
    if ([
      'CI',
      'TURBO_CACHE_DIR',
      'TURBO_API',
      'TURBO_FORCE',
      'TURBO_CONCURRENCY',
      'TURBO_SCOPE',
    ].includes(upper)) {
      delete env[key];
    }
  }
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  env[pathKey] = [dirname(process.execPath), env[pathKey] ?? ''].join(delimiter);
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) env[key] = value;
  }
  return env;
}

function createStubTree(t) {
  const root = mkdtempSync(join(tmpdir(), 'nessie-lint-repo-gates-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'), { recursive: true });
  copyFileSync(
    fileURLToPath(new URL('./lint-repo-gates.mjs', import.meta.url)),
    join(root, 'scripts/lint-repo-gates.mjs'),
  );
  copyFileSync(
    fileURLToPath(new URL('./with-turbo-cache.mjs', import.meta.url)),
    join(root, 'scripts/with-turbo-cache.mjs'),
  );
  mkdirSync(join(root, 'node_modules/turbo/bin'), { recursive: true });
  writeFileSync(
    join(root, 'node_modules/turbo/bin/turbo'),
    'process.stdout.write(JSON.stringify({'
      + 'argv: process.argv.slice(2),'
      + 'cacheDir: process.env.TURBO_CACHE_DIR ?? null,'
      + 'api: process.env.TURBO_API ?? null,'
      + 'force: process.env.TURBO_FORCE ?? null,'
      + 'concurrency: process.env.TURBO_CONCURRENCY ?? null,'
      + 'scope: process.env.TURBO_SCOPE ?? null,'
      + 'ci: process.env.CI ?? null'
      + '}));\n'
      + 'process.exit(Number(process.env.TURBO_STUB_EXIT || 0));\n',
  );
  return root;
}

test('REPO_LINT_TASKS, root package.json scripts, and turbo.json //#lint:* entries stay 1:1', () => {
  assert.ok(REPO_LINT_TASKS.includes('lint:module-dependencies'));
  assert.equal(new Set(REPO_LINT_TASKS).size, REPO_LINT_TASKS.length);

  const rootPackage = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  const turboConfig = JSON.parse(stripJsonComments(readFileSync(join(REPO_ROOT, 'turbo.json'), 'utf8')));
  const tasks = turboConfig.tasks ?? {};

  const turboRootLintTasks = Object.keys(tasks)
    .filter((key) => key.startsWith('//#lint:'))
    .map((key) => key.slice('//#'.length));

  assert.deepEqual([...turboRootLintTasks].sort(), [...REPO_LINT_TASKS].sort());

  for (const task of REPO_LINT_TASKS) {
    assert.equal(
      typeof rootPackage.scripts?.[task],
      'string',
      `root package.json must define scripts["${task}"]`,
    );
    assert.ok(rootPackage.scripts[task].trim().length > 0, `scripts["${task}"] must be non-empty`);
    assert.ok(tasks[`//#${task}`], `turbo.json must define //#${task}`);
  }
});

test('every //#lint:* task in turbo.json is cacheable with outputs: [] and explicit repo-root inputs', () => {
  const turboConfig = JSON.parse(stripJsonComments(readFileSync(join(REPO_ROOT, 'turbo.json'), 'utf8')));
  const tasks = turboConfig.tasks ?? {};

  for (const task of REPO_LINT_TASKS) {
    const config = tasks[`//#${task}`];
    assert.ok(config, `missing turbo.json task //#${task}`);
    assert.notEqual(config.cache, false, `//#${task} must remain cacheable`);
    assert.deepEqual(config.outputs, [], `//#${task} outputs must be []`);
    assert.ok(Array.isArray(config.inputs) && config.inputs.length > 0, `//#${task} must declare inputs`);

    const positiveInputs = config.inputs.filter((entry) => !entry.startsWith('!'));
    assert.ok(positiveInputs.length > 0, `//#${task} must declare at least one positive input`);

    for (const exclude of STANDARD_INPUT_EXCLUDES) {
      assert.equal(
        config.inputs.includes(exclude),
        true,
        `//#${task} inputs must exclude ${exclude}`,
      );
    }
  }
});

test('lint-repo-gates forwards cache/concurrency settings and ignores TURBO_SCOPE=--affected', (t) => {
  assert.deepEqual(repoLintTurboArgs(), ['run', ...REPO_LINT_TASKS, '--filter=//']);
  assert.deepEqual(repoLintTurboArgs(['--verbosity=1']), ['run', ...REPO_LINT_TASKS, '--filter=//', '--verbosity=1']);

  const expectedDefaultDir = join('/tmp/nessie-home', '.nessie', 'turbo-cache');
  const localEnv = buildRepoLintEnv(
    { TURBO_SCOPE: '--affected', TURBO_CONCURRENCY: '4' },
    { home: '/tmp/nessie-home' },
  );
  assert.equal(localEnv.TURBO_CACHE_DIR, expectedDefaultDir);
  assert.equal(localEnv.TURBO_CONCURRENCY, '4');
  assert.equal(localEnv.TURBO_FORCE, undefined);
  assert.equal(localEnv.TURBO_SCOPE, undefined);

  const ciEnv = buildRepoLintEnv(
    { CI: 'true', TURBO_API: 'http://127.0.0.1:41234', TURBO_SCOPE: '--affected' },
    { home: '/tmp/nessie-home' },
  );
  assert.equal(ciEnv.TURBO_CACHE_DIR, undefined);
  assert.equal(ciEnv.TURBO_API, 'http://127.0.0.1:41234');
  assert.equal(ciEnv.TURBO_SCOPE, undefined);

  const root = createStubTree(t);
  const entry = join(root, 'scripts/lint-repo-gates.mjs');

  const localRun = spawnSync(process.execPath, [entry], {
    cwd: root,
    encoding: 'utf8',
    env: cleanEnv({ TURBO_SCOPE: '--affected', TURBO_CONCURRENCY: '3' }),
  });
  assert.equal(localRun.status, 0, localRun.stderr);
  assert.deepEqual(JSON.parse(localRun.stdout), {
    argv: ['run', ...REPO_LINT_TASKS, '--filter=//'],
    cacheDir: join(homedir(), '.nessie', 'turbo-cache'),
    api: null,
    force: null,
    concurrency: '3',
    scope: null,
    ci: null,
  });

  const affectedWithFlags = spawnSync(process.execPath, [entry], {
    cwd: root,
    encoding: 'utf8',
    env: cleanEnv({
      CI: 'true',
      TURBO_API: 'http://127.0.0.1:41234',
      TURBO_SCOPE: '--affected --concurrency=2',
    }),
  });
  assert.equal(affectedWithFlags.status, 0, affectedWithFlags.stderr);
  assert.deepEqual(JSON.parse(affectedWithFlags.stdout), {
    argv: ['run', ...REPO_LINT_TASKS, '--filter=//'],
    cacheDir: null,
    api: 'http://127.0.0.1:41234',
    force: null,
    concurrency: null,
    scope: null,
    ci: 'true',
  });

  const failedRun = spawnSync(process.execPath, [entry], {
    cwd: root,
    encoding: 'utf8',
    env: cleanEnv({ TURBO_STUB_EXIT: '4' }),
  });
  assert.equal(failedRun.status, 4);
});

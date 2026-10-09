#!/usr/bin/env node

// CI scope resolver.
//
// Decides how much of the monorepo a CI run has to exercise, and emits the
// answer as GitHub Actions step outputs. Every job runs this once and guards
// its expensive steps on the result.
//
// Why this exists rather than `turbo --affected` alone: `--affected` compares
// package directories only. A change to a root file — eslint.config.js,
// tsconfig.base.json, the lockfile, a lint script under scripts/, or the
// workflow itself — selects ZERO packages, which would turn a CI-config change
// into a run that tests nothing while reporting green. Measured against this
// repo: touching .github/workflows/ci.yml selects 1 package (the root), and
// touching tsconfig.base.json selects the same. So any root-level change here
// forces `full` and the `--affected` filter is dropped for that run.
//
// Main compares with a successful ancestor run of this workflow, never itself
// or an unverified parent. Pending/failed changes stay in the diff. Nightly
// audits and root inputs still require full scope.
//
// Outputs (also printed to stderr for local debugging):
//   full          '1' when the whole repo must run; '' otherwise
//   code          '1' when any non-documentation file changed
//   desktop       '1' when the Tauri desktop bundle's inputs changed
//   windows_native '1' when Windows-native verification inputs changed
//   image_*       '1' when that production container image's inputs changed
//   test_*        '1' when that test group's inputs changed
//   smoke         '1' when the API/worker smoke path changed
//   upgrade       '1' when the API upgrade path changed
//   turbo_scope   '--affected' when narrowing is safe; '' when it is not
//
// Local use: `node scripts/ci-scope.mjs` prints the decision and the reason.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Root-level paths that no package directory owns. A change to any of them
// invalidates the whole graph, so `--affected` must not be trusted.
const GLOBAL_PREFIXES = ['.github/', 'scripts/', 'infrastructure/'];
const GLOBAL_FILES = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'tsconfig.json',
  'tsconfig.base.json',
  'eslint.config.js',
  'Makefile',
  '.dockerignore',
  '.markdown-doc-structure-baseline.json',
];

// Paths that cannot change how any code behaves. A run whose diff touches only
// these still lints (the markdown-structure gate lives in root lint) but skips
// the browser suites, the mock-LLM smoke and the desktop bundle.
const DOCS_PREFIXES = ['docs/', 'archive/', 'memory/', 'e2e/notes/', 'e2e/screenshots/'];
const DOCS_SUFFIXES = ['.md'];

// Inputs to `tauri build --bundles deb,appimage`. The bundle takes its
// frontend from https://app.nessie.works, not from a local admin build, so
// admin/api/worker changes cannot affect it. The Rust crate does pull in
// executor/windows-provenance through a Cargo path dependency.
const DESKTOP_PREFIXES = ['desktop/', 'executor/windows-provenance/', 'assets/'];

// Inputs to the Windows-native Rust and installer-authoring checks. This is
// intentionally wider than DESKTOP_PREFIXES: the standalone executor service,
// tray, Hyper-V bridge, guest payload, and WiX authoring all live under
// executor/. Root and workflow changes already force `full` above, so they
// cannot silently bypass this gate.
const WINDOWS_NATIVE_PREFIXES = ['desktop/', 'executor/', 'packages/executor-console/', 'assets/'];

// Inputs to the three production container images Deploy builds and ships:
//   admin ← admin/ + packages/ + api/prisma (its Prisma client)
//   web   ← web/ + packages/
//   app   ← api/, worker/, cli/, gateway/ + packages/
// Deliberately narrower than "all code": desktop/, mobile/, macos/, executor/
// and the test harnesses never enter a production image. Wider is not needed —
// infrastructure/ (the Dockerfiles), scripts/ and the root manifests already
// force `full` above, so no change to an image's build context can miss this.
const IMAGE_INPUTS = {
  app: ['api/', 'worker/', 'cli/', 'gateway/', 'packages/'],
  admin: ['admin/', 'packages/', 'api/prisma/'],
  web: ['web/', 'packages/'],
};

const SHARED_TEST_PREFIXES = ['packages/'];
const API_TEST_PREFIXES = ['api/', 'worker/']; // API imports the worker package.
const WORKER_TEST_PREFIXES = ['worker/', 'executor/', 'api/prisma/'];

function matchesPrefix(file, prefixes) {
  return prefixes.some((prefix) => file.startsWith(prefix));
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim();
}

function tryGit(args) {
  try {
    return git(args);
  } catch {
    return null;
  }
}

function resolveBase() {
  const candidates = [];
  if (process.env.CI_SCOPE_BASE) candidates.push(process.env.CI_SCOPE_BASE);
  if (process.env.GITHUB_BASE_REF) candidates.push(`origin/${process.env.GITHUB_BASE_REF}`);
  candidates.push('origin/main', 'main');
  for (const ref of candidates) {
    const base = tryGit(['merge-base', 'HEAD', ref]);
    if (base) return { base, ref };
  }
  return { base: null, ref: null };
}

function isGlobal(file) {
  return GLOBAL_FILES.includes(file) || GLOBAL_PREFIXES.some((p) => file.startsWith(p));
}

function isDocs(file) {
  return DOCS_PREFIXES.some((p) => file.startsWith(p)) || DOCS_SUFFIXES.some((s) => file.endsWith(s));
}

export function isWindowsNative(file) {
  return WINDOWS_NATIVE_PREFIXES.some((p) => file.startsWith(p));
}

export function isImage(file) {
  return Object.keys(IMAGE_INPUTS).some((name) => isImageInput(name, file));
}

export function isImageInput(name, file) {
  const prefixes = IMAGE_INPUTS[name];
  if (!prefixes) throw new Error(`Unknown production image ${name}`);
  // Every Dockerfile installs from the workspace manifests, even when that
  // package's source is outside this image's build closure.
  return file.endsWith('/package.json') || matchesPrefix(file, prefixes);
}

export function scopesForFiles(files, full = false) {
  const changed = (prefixes) => full || files.some((file) => matchesPrefix(file, prefixes));
  const code = full || files.some((file) => !isDocs(file));
  const sharedTests = changed(SHARED_TEST_PREFIXES);
  const apiTests = sharedTests || changed(API_TEST_PREFIXES);
  const workerTests = sharedTests || changed(WORKER_TEST_PREFIXES);
  const otherTests = full || files.some((file) => !isDocs(file)
    && (file.startsWith('api/prisma/')
      || (!file.startsWith('api/') && !file.startsWith('worker/'))));
  const smoke = apiTests || workerTests;
  return {
    code,
    desktop: changed(DESKTOP_PREFIXES),
    windows_native: changed(WINDOWS_NATIVE_PREFIXES),
    images: full || files.some(isImage),
    image_app: full || files.some((file) => isImageInput('app', file)),
    image_admin: full || files.some((file) => isImageInput('admin', file)),
    image_web: full || files.some((file) => isImageInput('web', file)),
    test_api: apiTests,
    test_worker: workerTests,
    test_other: otherTests,
    smoke,
    upgrade: changed(['api/']),
  };
}

export function verifiedBase(runs, { workflow, repository, head, isAncestor }) {
  return runs.filter((run) => run.conclusion === 'success' && run.event === 'push'
    && run.head_branch === 'main' && run.path === `.github/workflows/${workflow}`
    && run.head_repository?.full_name?.toLowerCase() === repository.toLowerCase()
    && /^[a-f0-9]{40}$/.test(run.head_sha) && run.head_sha !== head)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .find((run) => isAncestor(run.head_sha));
}

function mainBase() {
  const repository = process.env.GITHUB_REPOSITORY;
  const workflow = process.env.CI_SCOPE_WORKFLOW || 'ci.yml';
  if (!repository || !process.env.GH_TOKEN) return { base: null, ref: null };
  try {
    const response = execFileSync('gh', ['api',
      `repos/${repository}/actions/workflows/${workflow}/runs?branch=main&event=push&status=success&per_page=100`,
    ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    const run = verifiedBase(JSON.parse(response).workflow_runs, {
      workflow, repository, head: git(['rev-parse', 'HEAD']),
      isAncestor: (sha) => tryGit(['merge-base', '--is-ancestor', sha, 'HEAD']) !== null,
    });
    return run ? { base: run.head_sha, ref: `verified main run ${run.id}`, runId: run.id }
      : { base: null, ref: null };
  } catch {
    return { base: null, ref: null };
  }
}

function decide() {
  const ref = process.env.GITHUB_REF ?? '';
  if (process.env.GITHUB_EVENT_NAME === 'schedule') {
    return { full: true, reason: 'nightly audit — no scope or cache skips' };
  }

  const onMain = ref === 'refs/heads/main';
  const { base, ref: baseRef, runId } = onMain ? mainBase() : resolveBase();
  if (!base) {
    return { full: true, reason: onMain ? 'no trusted successful main ancestor run'
      : 'no merge-base against origin/main or main (shallow checkout?)' };
  }

  const diff = tryGit(['diff', '--name-only', base, 'HEAD']);
  if (diff === null) {
    return { full: true, reason: `git diff against ${base} failed` };
  }

  const files = diff.split('\n').filter(Boolean);
  if (files.length === 0 && !onMain) {
    return { full: true, reason: `no files differ from ${baseRef}` };
  }

  const globals = files.filter(isGlobal);
  if (globals.length > 0) {
    return {
      full: true,
      files,
      reason: `root-level change, package filtering is not trustworthy: ${globals.slice(0, 5).join(', ')}`,
    };
  }

  return {
    full: false,
    files,
    base,
    runId,
    reason: `${files.length} file(s) changed since ${baseRef}, all inside package directories`,
  };
}

function run() {
  const decision = decide();
  const files = decision.files ?? [];
  const scopes = scopesForFiles(files, decision.full);

  const outputs = {
    full: decision.full ? '1' : '',
    ...Object.fromEntries(Object.entries(scopes).map(([key, value]) => [key, value ? '1' : ''])),
    test_leg: ({ api: scopes.test_api, 'worker-unit': scopes.test_worker,
      'worker-db': scopes.test_worker, executors: scopes.test_other,
      other: scopes.test_other })[process.env.CI_TEST_GROUP] ? '1' : '',
    turbo_scope: decision.full ? '' : '--affected',
    base: decision.base || '',
    base_run_id: decision.runId ? String(decision.runId) : '',
  };

  if (decision.base && process.env.GITHUB_ENV) {
    fs.appendFileSync(process.env.GITHUB_ENV, `TURBO_SCM_BASE=${decision.base}\n`);
  }

  process.stderr.write(`CI scope: ${decision.reason}\n`);
  for (const [key, value] of Object.entries(outputs)) {
    process.stderr.write(`  ${key.padEnd(15)} ${value === '' ? '(empty)' : value}\n`);
  }

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      Object.entries(outputs)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n') + '\n',
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run();
}

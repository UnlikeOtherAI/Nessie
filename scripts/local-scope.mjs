#!/usr/bin/env node

// Local scoped change resolver for developer worktrees.
//
// Maps git changes (committed since merge-base with origin/main or main, plus
// staged, unstaged, and untracked edits) — or an explicit `--files` list — to:
//   1. Affected pnpm workspace packages (via workspace dependency graph)
//   2. Affected `@nessie/worker` 8 components (2 DB-free `unit-*` + 6 Postgres `db-*`)
//   3. Affected `@nessie/admin` 6 unit components (via `resolveAffectedAdminComponents`)
//   4. Affected `@nessie/api` 10 test components (via `resolveAffectedApiComponents`)
//   5. Separate `admin/e2e/**` classification (never scheduled without `--ui` / `--e2e`)
//   6. Phase 1 `^build` dependency closure for cached Turbo pre-builds

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { ADMIN_COMPONENT_IDS, resolveAffectedAdminComponents } from './admin-components.mjs';
import { API_COMPONENT_IDS, resolveAffectedApiComponents } from './api-components.mjs';
import { expandExecutorChanges } from './executor-source.mjs';
import {
  WORKER_COMPONENT_IDS,
  WORKER_DB_COMPONENT_IDS,
  WORKER_UNIT_COMPONENT_IDS,
  resolveAffectedWorkerComponents,
} from './worker-components.mjs';

const DEFAULT_REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const GLOBAL_WORKSPACE_FILES = new Set([
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.json',
  'tsconfig.base.json',
  'eslint.config.js',
  'turbo.json',
  'turbo.jsonc',
]);

const SKIP_WALK_DIRS = new Set(['node_modules', '.git', '.artifacts', 'dist', 'build', 'target']);

const TEST_DOC_PREFIXES = ['docs/platform-skills/', 'docs/contracts/', 'docs/examples/themes/'];
const SUPPORTED_APPS_JSON = 'docs/plans/2026-11-17-supported-apps/services.json';
const T3_SESSION_SOURCE_PREFIXES = [
  'executor/packaging/session-engine/',
  'executor/patches/t3-session/',
  'executor/src/t3-session/requests/',
];

const SCRIPT_TEST_ALIASES = new Map([
  ['scripts/run-local-tests.mjs', 'scripts/local-scope.test.mjs'],
  ['scripts/with-turbo-cache.mjs', 'scripts/turbo-scoped.test.mjs'],
  ['scripts/lint-repo-gates.mjs', 'scripts/lint-repo-gates.test.mjs'],
  ['api/scripts/run-api-component.mjs', 'scripts/api-components.test.mjs'],
  ['worker/scripts/run-worker-component.mjs', 'scripts/worker-components.test.mjs'],
  ['admin/scripts/run-tests.mjs', 'admin/scripts/run-tests.test.mjs'],
]);

/** Normalize any repo-relative file path to POSIX separators without leading `./` or `/`. */
export function normalizeRepoPath(filePath) {
  let normalized = String(filePath ?? '').trim().replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
  if (normalized.startsWith('/')) normalized = normalized.slice(1);
  return normalized;
}

function splitNulPaths(output) {
  return String(output ?? '')
    .split('\0')
    .map(normalizeRepoPath)
    .filter(Boolean);
}

function parseWorkspaceGlobs(yamlText) {
  const section = /^packages:\s*\r?\n((?:[ \t]+[^\r\n]*(?:\r?\n|$))*)/m.exec(yamlText)?.[1] ?? '';
  return [...section.matchAll(/^\s*-\s*["']?([^\s"']+)["']?\s*$/gm)]
    .map((match) => normalizeRepoPath(match[1]))
    .filter(Boolean);
}

function expandWorkspaceDirs(repoRoot, patterns) {
  const dirs = new Set();
  const includes = patterns.filter((pattern) => !pattern.startsWith('!'));
  const excludes = patterns.filter((pattern) => pattern.startsWith('!')).map((pattern) => pattern.slice(1));

  const isExcluded = (relDir) => excludes.some((pattern) => posix.matchesGlob(relDir, pattern));

  const visitGlob = (currentRel, pattern) => {
    const absDir = currentRel ? join(repoRoot, currentRel) : repoRoot;
    if (!existsSync(absDir)) return;
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || SKIP_WALK_DIRS.has(entry.name)) continue;
      const childRel = currentRel ? `${currentRel}/${entry.name}` : entry.name;
      if (posix.matchesGlob(childRel, pattern) && !isExcluded(childRel)) {
        if (existsSync(join(repoRoot, childRel, 'package.json'))) dirs.add(childRel);
      }
      if (pattern.includes('**')) visitGlob(childRel, pattern);
    }
  };

  for (const pattern of includes) {
    if (!pattern.includes('*')) {
      if (!isExcluded(pattern) && existsSync(join(repoRoot, pattern, 'package.json'))) {
        dirs.add(pattern);
      }
      continue;
    }
    const prefixSegments = [];
    for (const segment of pattern.split('/')) {
      if (segment.includes('*')) break;
      prefixSegments.push(segment);
    }
    const baseRel = prefixSegments.join('/');
    visitGlob(baseRel, pattern);
  }

  return [...dirs].sort();
}

/**
 * Discover pnpm workspace packages, scripts, and internal dependency edges
 * from `pnpm-workspace.yaml` and each package's `package.json`.
 */
export function discoverWorkspacePackages(repoRoot = DEFAULT_REPO_ROOT) {
  const workspacePath = join(repoRoot, 'pnpm-workspace.yaml');
  if (!existsSync(workspacePath)) {
    throw new Error(`Missing pnpm-workspace.yaml at ${workspacePath}`);
  }
  const patterns = parseWorkspaceGlobs(readFileSync(workspacePath, 'utf8'));
  const packageDirs = expandWorkspaceDirs(repoRoot, patterns);

  const byName = new Map();
  const rawPackages = [];
  for (const dir of packageDirs) {
    const manifestPath = join(repoRoot, dir, 'package.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (typeof manifest.name !== 'string' || !manifest.name) continue;
    const scripts = manifest.scripts ?? {};
    const combinedDeps = {
      ...(manifest.dependencies ?? {}),
      ...(manifest.devDependencies ?? {}),
      ...(manifest.optionalDependencies ?? {}),
    };
    rawPackages.push({ name: manifest.name, dir, scripts, combinedDeps });
  }

  const workspaceNames = new Set(rawPackages.map((pkg) => pkg.name));
  const dependentsOf = new Map([...workspaceNames].map((name) => [name, new Set()]));

  for (const pkg of rawPackages) {
    const workspaceDeps = Object.keys(pkg.combinedDeps)
      .filter((depName) => depName !== pkg.name && workspaceNames.has(depName))
      .sort();
    for (const depName of workspaceDeps) {
      dependentsOf.get(depName)?.add(pkg.name);
    }
    byName.set(pkg.name, {
      name: pkg.name,
      dir: pkg.dir,
      scripts: pkg.scripts,
      hasBuild: typeof pkg.scripts.build === 'string' && pkg.scripts.build.trim().length > 0,
      hasTest: typeof pkg.scripts.test === 'string' && pkg.scripts.test.trim().length > 0,
      workspaceDeps,
    });
  }

  const packagesByDirDesc = [...byName.values()].sort((a, b) => b.dir.length - a.dir.length);
  return { byName, dependentsOf, packagesByDirDesc };
}

function defaultGitRunner(repoRoot) {
  return (args, cwd = repoRoot) => execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function tryRunGit(runGit, args, cwd) {
  try {
    return runGit(args, cwd);
  } catch {
    return null;
  }
}

function resolveGitMergeBase(runGit, baseRef) {
  if (baseRef) {
    const base = tryRunGit(runGit, ['merge-base', 'HEAD', baseRef]);
    const trimmed = base?.trim();
    if (!trimmed) {
      throw new Error(`Could not resolve git merge-base between HEAD and "${baseRef}"`);
    }
    return { baseRef, baseCommit: trimmed };
  }
  for (const candidate of ['origin/main', 'main']) {
    const base = tryRunGit(runGit, ['merge-base', 'HEAD', candidate]);
    const trimmed = base?.trim();
    if (trimmed) return { baseRef: candidate, baseCommit: trimmed };
  }
  return { baseRef: null, baseCommit: null };
}

/**
 * Collect changed repository-relative files from explicit `--files` or from git
 * (merge-base against `origin/main` or `main`, plus staged, unstaged, and untracked changes).
 */
export function collectChangedFiles({ repoRoot = DEFAULT_REPO_ROOT, baseRef, files, gitRunner } = {}) {
  if (Array.isArray(files)) {
    const normalized = [...new Set(files.map(normalizeRepoPath).filter(Boolean))].sort();
    return {
      changedFiles: normalized,
      baseRef: baseRef ?? null,
      baseCommit: null,
      source: 'explicit-files',
    };
  }

  const runGit = gitRunner ?? defaultGitRunner(repoRoot);
  const resolvedBase = resolveGitMergeBase(runGit, baseRef);
  const changed = new Set();

  if (resolvedBase.baseCommit) {
    const committedRaw = splitNulPaths(
      tryRunGit(runGit, ['diff', '--name-only', '-z', resolvedBase.baseCommit, 'HEAD']) ?? '',
    );
    let expanded = committedRaw;
    if (committedRaw.includes('executor')) {
      try {
        expanded = expandExecutorChanges(
          committedRaw,
          resolvedBase.baseCommit,
          'HEAD',
          (args, cwd = repoRoot) => runGit(args, cwd).trim(),
          repoRoot,
        );
      } catch {
        expanded = committedRaw;
      }
    }
    for (const file of expanded) changed.add(normalizeRepoPath(file));
  }

  for (const args of [
    ['diff', '--name-only', '--cached', '-z'],
    ['diff', '--name-only', '-z'],
    ['ls-files', '--others', '--exclude-standard', '-z'],
  ]) {
    const output = tryRunGit(runGit, args);
    if (output) {
      for (const file of splitNulPaths(output)) changed.add(file);
    }
  }

  const executorDir = join(repoRoot, 'executor');
  if (existsSync(join(executorDir, '.git'))) {
    for (const args of [
      ['diff', '--name-only', '--cached', '-z'],
      ['diff', '--name-only', '-z'],
      ['ls-files', '--others', '--exclude-standard', '-z'],
    ]) {
      const output = tryRunGit(runGit, args, executorDir);
      if (output) {
        for (const file of splitNulPaths(output)) changed.add(`executor/${file}`);
      }
    }
  }

  return {
    changedFiles: [...changed].sort(),
    baseRef: resolvedBase.baseRef,
    baseCommit: resolvedBase.baseCommit,
    source: 'git',
  };
}

function isAdminE2eFile(file) {
  return file === 'admin/e2e' || file.startsWith('admin/e2e/');
}

function isWorkerOwnTestFile(file) {
  return (file.startsWith('worker/src/') || file.startsWith('worker/test/')) && file.endsWith('.test.ts');
}

function isPureDocumentationFile(file) {
  if (file === SUPPORTED_APPS_JSON) return false;
  if (TEST_DOC_PREFIXES.some((prefix) => file.startsWith(prefix))) return false;
  if (
    file.startsWith('docs/')
    && (resolveAffectedApiComponents([file]).length > 0 || resolveAffectedWorkerComponents([file]).length > 0)
  ) {
    return false;
  }
  if (file.startsWith('docs/') || file.startsWith('archive/') || file.startsWith('memory/')) return true;
  if (file.startsWith('e2e/notes/') || file.startsWith('e2e/screenshots/')) return true;
  if (file.endsWith('.md') && !/(?:^|\/)(?:test|tests|fixtures|__fixtures__)\//.test(file)) return true;
  return false;
}

function collectMatchedAdminE2eScripts(adminE2eFiles, adminScripts = {}) {
  if (adminE2eFiles.length === 0) return [];
  const entries = Object.entries(adminScripts).filter(
    ([name, cmd]) => name.startsWith('test:e2e:') && typeof cmd === 'string',
  );
  const matched = new Set();
  for (const file of adminE2eFiles) {
    const relFromAdmin = file.slice('admin/'.length);
    const exactMatches = entries.filter(([, cmd]) => cmd.includes(relFromAdmin));
    if (exactMatches.length > 0) {
      for (const [name] of exactMatches) matched.add(name);
      continue;
    }
    const dir = relFromAdmin.slice('e2e/'.length).split('/')[0];
    if (!dir) continue;
    for (const [name, cmd] of entries) {
      if (cmd.includes(`e2e/${dir}/`)) matched.add(name);
    }
  }
  return [...matched].sort();
}

function resolveRootScriptTests(repoRoot, files) {
  const tests = new Set();
  for (const file of files) {
    const alias = SCRIPT_TEST_ALIASES.get(file);
    if (alias && existsSync(join(repoRoot, alias))) tests.add(alias);
    if (file === 'admin/scripts/run-tests.test.mjs' && existsSync(join(repoRoot, file))) {
      tests.add(file);
      continue;
    }
    if (/^scripts\/[^/]+\.test\.mjs$/.test(file) && existsSync(join(repoRoot, file))) {
      tests.add(file);
      continue;
    }
    const match = /^scripts\/([^/]+)\.mjs$/.exec(file);
    if (match) {
      const candidate = `scripts/${match[1]}.test.mjs`;
      if (existsSync(join(repoRoot, candidate))) tests.add(candidate);
    }
  }
  return [...tests].sort();
}

function collectTransitiveDependents(startNames, dependentsOf) {
  const visited = new Set(startNames);
  const queue = [...startNames];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const dependent of dependentsOf.get(current) ?? []) {
      if (!visited.has(dependent)) {
        visited.add(dependent);
        queue.push(dependent);
      }
    }
  }
  return visited;
}

function collectUpstreamBuildPackages(consumers, workspace) {
  const builds = new Set();
  const visited = new Set();
  const queue = [];

  const enqueueDeps = (pkgName) => {
    const info = workspace.byName.get(pkgName);
    if (!info) return;
    for (const dep of info.workspaceDeps) {
      if (!visited.has(dep)) {
        visited.add(dep);
        queue.push(dep);
      }
    }
  };

  for (const consumer of consumers) enqueueDeps(consumer);

  // Honor explicit package#test build edges declared in turbo.json.
  if (consumers.has('@nessie/worker')) {
    if (workspace.byName.get('@nessie/worker')?.hasBuild) builds.add('@nessie/worker');
    if (workspace.byName.get('@nessie/local-inference-host')?.hasBuild) {
      builds.add('@nessie/local-inference-host');
      enqueueDeps('@nessie/local-inference-host');
    }
  }
  if (consumers.has('@nessie/t3-session-source')) {
    if (workspace.byName.get('@nessie/t3-session-source')?.hasBuild) {
      builds.add('@nessie/t3-session-source');
    }
  }

  while (queue.length > 0) {
    const pkgName = queue.shift();
    const info = workspace.byName.get(pkgName);
    if (!info) continue;
    if (info.hasBuild) builds.add(pkgName);
    enqueueDeps(pkgName);
  }

  return [...builds].sort();
}

/**
 * Resolve changed files into affected workspace packages, worker/admin/API components,
 * isolated `admin/e2e/**` entries, and Phase 1 `^build` dependency closure.
 */
export function resolveLocalScope({
  repoRoot = DEFAULT_REPO_ROOT,
  changedFiles = [],
  baseRef = null,
  baseCommit = null,
  all = false,
  ui = false,
  e2e = false,
  workspace,
} = {}) {
  const ws = workspace ?? discoverWorkspacePackages(repoRoot);
  const normalizedFiles = [...new Set(changedFiles.map(normalizeRepoPath).filter(Boolean))].sort();
  const adminE2eFiles = normalizedFiles.filter(isAdminE2eFile);
  const nonE2eFiles = normalizedFiles.filter((file) => !isAdminE2eFile(file));
  const adminE2eUnitTestFiles = adminE2eFiles.filter((file) => /\.(?:test|check)\.mjs$/.test(file));
  const matchedAdminE2eScripts = collectMatchedAdminE2eScripts(
    adminE2eFiles,
    ws.byName.get('@nessie/admin')?.scripts,
  );
  const affectedRootScriptTests = resolveRootScriptTests(repoRoot, nonE2eFiles);

  let affectedApiComponents = [];
  let affectedWorkerComponents = [];
  let affectedAdminComponents = [];
  const affectedPackageSet = new Set();
  let fullWorkspaceScope = false;

  if (all) {
    fullWorkspaceScope = true;
    for (const pkg of ws.byName.values()) {
      if (pkg.hasTest) affectedPackageSet.add(pkg.name);
    }
    affectedApiComponents = [...API_COMPONENT_IDS];
    affectedWorkerComponents = ws.byName.has('@nessie/worker') ? [...WORKER_COMPONENT_IDS] : [];
    affectedAdminComponents = ws.byName.has('@nessie/admin') ? [...ADMIN_COMPONENT_IDS] : [];
  } else if (nonE2eFiles.length > 0) {
    const hasGlobalChange = nonE2eFiles.some(
      (file) => GLOBAL_WORKSPACE_FILES.has(file) || file.startsWith('api/prisma/'),
    );
    if (hasGlobalChange) {
      fullWorkspaceScope = true;
      for (const pkg of ws.byName.values()) {
        if (pkg.hasTest) affectedPackageSet.add(pkg.name);
      }
      affectedApiComponents = [...API_COMPONENT_IDS];
      affectedWorkerComponents = ws.byName.has('@nessie/worker') ? [...WORKER_COMPONENT_IDS] : [];
      affectedAdminComponents = ws.byName.has('@nessie/admin') ? [...ADMIN_COMPONENT_IDS] : [];
    } else {
      const directPackages = new Set();
      for (const file of nonE2eFiles) {
        if (isPureDocumentationFile(file)) continue;
        if (['native/dictation/contract.ts', 'native/dictation/transcription.ts'].includes(file)) {
          if (ws.byName.has('@nessie/admin')) directPackages.add('@nessie/admin');
          if (ws.byName.has('@nessie/mobile')) directPackages.add('@nessie/mobile');
        } else if (file.startsWith('native/dictation/') && ws.byName.has('@nessie/mobile')) {
          directPackages.add('@nessie/mobile');
        }
        if (file === SUPPORTED_APPS_JSON && ws.byName.has('@nessie/nessie-apps')) {
          directPackages.add('@nessie/nessie-apps');
        }
        if (T3_SESSION_SOURCE_PREFIXES.some((prefix) => file.startsWith(prefix))
          && ws.byName.has('@nessie/t3-session-source')) {
          directPackages.add('@nessie/t3-session-source');
        }
        const owner = ws.packagesByDirDesc.find((pkg) => file === pkg.dir || file.startsWith(`${pkg.dir}/`));
        if (owner) {
          if (owner.name === '@nessie/worker' && isWorkerOwnTestFile(file)) continue;
          directPackages.add(owner.name);
        }
      }

      const reached = collectTransitiveDependents(directPackages, ws.dependentsOf);
      for (const pkgName of reached) {
        if (pkgName === '@nessie/api' || pkgName === '@nessie/worker') continue;
        if (ws.byName.get(pkgName)?.hasTest) affectedPackageSet.add(pkgName);
      }

      const componentCandidateFiles = nonE2eFiles.filter((file) => !isPureDocumentationFile(file));

      affectedWorkerComponents = resolveAffectedWorkerComponents(componentCandidateFiles);
      if (reached.has('@nessie/worker') && affectedWorkerComponents.length === 0) {
        affectedWorkerComponents = [...WORKER_COMPONENT_IDS];
      }
      if (affectedWorkerComponents.length > 0 && ws.byName.has('@nessie/worker')) {
        affectedPackageSet.add('@nessie/worker');
      }

      const apiCandidateFiles = componentCandidateFiles.filter((file) => !isWorkerOwnTestFile(file));
      affectedApiComponents = resolveAffectedApiComponents(apiCandidateFiles);
      if (reached.has('@nessie/api') && affectedApiComponents.length === 0) {
        affectedApiComponents = [...API_COMPONENT_IDS];
      }
      if (affectedApiComponents.length > 0 && ws.byName.has('@nessie/api')) {
        affectedPackageSet.add('@nessie/api');
      }

      const shouldResolveAdmin = affectedPackageSet.has('@nessie/admin')
        || componentCandidateFiles.some(
          (file) => file.startsWith('admin/') || file === 'infrastructure/docker/admin-nginx.conf',
        );
      affectedAdminComponents = shouldResolveAdmin
        ? resolveAffectedAdminComponents(componentCandidateFiles, { adminDir: join(repoRoot, 'admin') })
        : [];
      if (
        affectedPackageSet.has('@nessie/admin')
        && affectedAdminComponents.length === 0
        && !componentCandidateFiles.every((file) => file.startsWith('admin/test/'))
      ) {
        affectedAdminComponents = [...ADMIN_COMPONENT_IDS];
      }
      if (affectedAdminComponents.length > 0 && ws.byName.has('@nessie/admin')) {
        affectedPackageSet.add('@nessie/admin');
      }
    }
  }

  const workerUnitSet = new Set(WORKER_UNIT_COMPONENT_IDS);
  const workerDbSet = new Set(WORKER_DB_COMPONENT_IDS);
  const affectedWorkerUnitComponents = affectedWorkerComponents.filter((id) => workerUnitSet.has(id));
  const affectedWorkerDbComponents = affectedWorkerComponents.filter((id) => workerDbSet.has(id));

  const affectedPackages = [...affectedPackageSet].sort();
  const hasAdminRelevance = all || affectedPackageSet.has('@nessie/admin') || adminE2eFiles.length > 0;
  const includeAdminUi = Boolean(ui && hasAdminRelevance);
  const includeAdminE2e = Boolean(e2e && hasAdminRelevance);

  const buildConsumers = new Set(affectedPackages);
  if (affectedWorkerComponents.length > 0) {
    buildConsumers.add('@nessie/worker');
  }
  if (includeAdminUi || includeAdminE2e) {
    buildConsumers.add('@nessie/admin');
  }
  const phase1BuildPackages = collectUpstreamBuildPackages(buildConsumers, ws);
  const requiresDatabase = affectedWorkerDbComponents.length > 0 || affectedApiComponents.length > 0;

  return {
    baseRef,
    baseCommit,
    all,
    fullWorkspaceScope,
    changedFiles: normalizedFiles,
    adminE2eFiles,
    adminE2eUnitTestFiles,
    matchedAdminE2eScripts,
    affectedRootScriptTests,
    affectedPackages,
    affectedWorkerComponents,
    affectedWorkerUnitComponents,
    affectedWorkerDbComponents,
    affectedAdminComponents,
    affectedApiComponents,
    includeAdminUi,
    includeAdminE2e,
    phase1BuildPackages,
    requiresDatabase,
  };
}

function parseCliArgs(argv) {
  let baseRef;
  let files;
  let all = false;
  let ui = false;
  let e2e = false;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--all') all = true;
    else if (token === '--ui') ui = true;
    else if (token === '--e2e') e2e = true;
    else if (token === '--json') json = true;
    else if (token.startsWith('--base=')) baseRef = token.slice('--base='.length);
    else if (token === '--base') {
      i += 1;
      if (i >= argv.length) throw new Error('--base requires a git ref');
      baseRef = argv[i];
    } else if (token.startsWith('--files=')) {
      files = [...(files ?? []), ...token.slice('--files='.length).split(',').filter(Boolean)];
    } else if (token === '--files') {
      i += 1;
      if (i >= argv.length) throw new Error('--files requires a comma-separated file list');
      files = [...(files ?? []), ...argv[i].split(',').filter(Boolean)];
    } else {
      throw new Error(`Unknown option "${token}"`);
    }
  }
  return { baseRef, files, all, ui, e2e, json };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const options = parseCliArgs(process.argv.slice(2));
    const collected = collectChangedFiles({ baseRef: options.baseRef, files: options.files });
    const scope = resolveLocalScope({
      changedFiles: collected.changedFiles,
      baseRef: collected.baseRef,
      baseCommit: collected.baseCommit,
      all: options.all,
      ui: options.ui,
      e2e: options.e2e,
    });
    if (options.json) {
      process.stdout.write(`${JSON.stringify(scope, null, 2)}\n`);
    } else {
      console.log(`Changed files (${scope.changedFiles.length}): ${scope.changedFiles.join(', ') || '(none)'}`);
      console.log(`Affected packages: ${scope.affectedPackages.join(', ') || '(none)'}`);
      console.log(`Affected worker components: ${scope.affectedWorkerComponents.join(', ') || '(none)'}`);
      console.log(`Affected admin components: ${scope.affectedAdminComponents.join(', ') || '(none)'}`);
      console.log(`Affected API components: ${scope.affectedApiComponents.join(', ') || '(none)'}`);
      console.log(`Admin e2e files (isolated): ${scope.adminE2eFiles.join(', ') || '(none)'}`);
      console.log(`Phase 1 ^build packages: ${scope.phase1BuildPackages.join(', ') || '(none)'}`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}

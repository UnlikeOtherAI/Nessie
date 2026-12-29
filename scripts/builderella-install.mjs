import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const STATE_VERSION = 1;
const STATE_FILE = '.builderella-hoisted-state.json';

function toPosix(filePath) {
  return filePath.split(sep).join(posix.sep);
}

export function parseWorkspacePatterns(yamlText) {
  const patterns = [];
  let inPackages = false;
  for (const rawLine of yamlText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!rawLine.startsWith(' ') && !rawLine.startsWith('\t')) {
      inPackages = trimmed === 'packages:';
      continue;
    }
    if (!inPackages) continue;
    const match = trimmed.match(/^-\s+(['"]?)(.+?)\1\s*$/);
    if (match) patterns.push(match[2].replace(/\/+$/, ''));
  }
  return patterns;
}

export function discoverWorkspacePackages(workspaceRoot) {
  const workspaceFile = join(workspaceRoot, 'pnpm-workspace.yaml');
  if (!existsSync(workspaceFile)) return [];
  const patterns = parseWorkspacePatterns(readFileSync(workspaceFile, 'utf8'));
  const found = new Set();

  for (const pattern of patterns) {
    if (pattern.startsWith('!')) continue;
    if (pattern.endsWith('/*')) {
      const parentRel = pattern.slice(0, -2);
      const parentAbs = join(workspaceRoot, parentRel);
      if (!existsSync(parentAbs)) continue;
      for (const entry of readdirSync(parentAbs, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const pkgRel = toPosix(join(parentRel, entry.name));
        if (existsSync(join(workspaceRoot, pkgRel, 'package.json'))) {
          found.add(pkgRel);
        }
      }
    } else if (!pattern.includes('*')) {
      if (existsSync(join(workspaceRoot, pattern, 'package.json'))) {
        found.add(toPosix(pattern));
      }
    }
  }
  return [...found].sort();
}

export function computeWorkspaceFingerprint(workspaceRoot, packages, platform = process.platform, arch = process.arch) {
  const hash = createHash('sha256');
  hash.update(`v${STATE_VERSION}\0${platform}\0${arch}\0`);

  for (const rel of ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json']) {
    const full = join(workspaceRoot, rel);
    if (!existsSync(full)) return null;
    hash.update(`root:${rel}\0`);
    hash.update(readFileSync(full));
    hash.update('\0');
  }

  for (const pkg of packages) {
    const manifest = join(workspaceRoot, pkg, 'package.json');
    if (!existsSync(manifest)) continue;
    hash.update(`pkg:${pkg}\0`);
    hash.update(readFileSync(manifest));
    hash.update('\0');
  }
  return hash.digest('hex');
}

function linkDirectory(target, linkPath, platform = process.platform) {
  mkdirSync(dirname(linkPath), { recursive: true });
  rmSync(linkPath, { recursive: true, force: true });
  const linkType = platform === 'win32' ? 'junction' : 'dir';
  const linkTarget = platform === 'win32' ? resolve(target) : target;
  symlinkSync(linkTarget, linkPath, linkType);
}

function moveDirectory(src, dest) {
  mkdirSync(dirname(dest), { recursive: true });
  rmSync(dest, { recursive: true, force: true });
  try {
    renameSync(src, dest);
  } catch (error) {
    if (error && error.code !== 'EXDEV' && error.code !== 'EPERM' && error.code !== 'EBUSY') {
      throw error;
    }
    cpSync(src, dest, { recursive: true, verbatimSymlinks: true });
    rmSync(src, { recursive: true, force: true });
  }
}

function listNodeModulesEntries(nmDir) {
  const entries = [];
  for (const entry of readdirSync(nmDir, { withFileTypes: true })) {
    if (entry.name === '.bin' || entry.name === '.modules.yaml') continue;
    if (entry.name.startsWith('@') && entry.isDirectory() && !entry.isSymbolicLink()) {
      const scopeDir = join(nmDir, entry.name);
      for (const child of readdirSync(scopeDir)) {
        entries.push(`${entry.name}/${child}`);
      }
      continue;
    }
    entries.push(entry.name);
  }
  return entries.sort();
}

export function restoreWarmInstall({ workspaceRoot, cacheDir, fingerprint, platform = process.platform }) {
  const modulesDir = join(cacheDir, 'node_modules');
  const subRoot = join(cacheDir, 'sub');
  const statePath = join(cacheDir, STATE_FILE);

  if (!existsSync(statePath) || !existsSync(join(modulesDir, '.modules.yaml'))) {
    return null;
  }

  let state;
  try {
    state = JSON.parse(readFileSync(statePath, 'utf8'));
  } catch {
    return null;
  }

  if (
    !state ||
    state.version !== STATE_VERSION ||
    state.fingerprint !== fingerprint ||
    !Array.isArray(state.subPackages) ||
    !Array.isArray(state.workspaceLinks) ||
    !Array.isArray(state.binPackages)
  ) {
    return null;
  }

  for (const item of state.subPackages) {
    if (!existsSync(join(subRoot, item.pkg, 'node_modules', item.name))) {
      return null;
    }
  }
  for (const pkg of state.binPackages) {
    if (!existsSync(join(subRoot, pkg, 'node_modules', '.bin'))) {
      return null;
    }
  }
  for (const link of state.workspaceLinks) {
    if (!existsSync(join(workspaceRoot, link.target))) {
      return null;
    }
  }

  linkDirectory(modulesDir, join(workspaceRoot, 'node_modules'), platform);

  for (const item of state.subPackages) {
    const cachedPkg = join(subRoot, item.pkg, 'node_modules', item.name);
    const dest = join(workspaceRoot, item.pkg, 'node_modules', item.name);
    linkDirectory(cachedPkg, dest, platform);
  }

  for (const pkg of state.binPackages) {
    const cachedBin = join(subRoot, pkg, 'node_modules', '.bin');
    const destBin = join(workspaceRoot, pkg, 'node_modules', '.bin');
    mkdirSync(dirname(destBin), { recursive: true });
    rmSync(destBin, { recursive: true, force: true });
    cpSync(cachedBin, destBin, { recursive: true, verbatimSymlinks: true });
  }

  for (const link of state.workspaceLinks) {
    const dest = join(workspaceRoot, link.pkg, 'node_modules', link.name);
    const targetAbs = join(workspaceRoot, link.target);
    const linkTarget = platform === 'win32' ? targetAbs : relative(dirname(dest), targetAbs);
    linkDirectory(linkTarget, dest, platform);
  }

  return {
    subPackages: state.subPackages.length,
    workspaceLinks: state.workspaceLinks.length,
    binPackages: state.binPackages.length,
  };
}

export function captureWarmInstall({ workspaceRoot, cacheDir, packages, fingerprint, platform = process.platform }) {
  const subRoot = join(cacheDir, 'sub');
  const statePath = join(cacheDir, STATE_FILE);
  rmSync(subRoot, { recursive: true, force: true });

  const subPackages = [];
  const workspaceLinks = [];
  const binPackages = [];

  for (const pkg of packages) {
    const nmDir = join(workspaceRoot, pkg, 'node_modules');
    if (!existsSync(nmDir)) continue;

    const binDir = join(nmDir, '.bin');
    if (existsSync(binDir)) {
      const cachedBin = join(subRoot, pkg, 'node_modules', '.bin');
      mkdirSync(dirname(cachedBin), { recursive: true });
      cpSync(binDir, cachedBin, { recursive: true, verbatimSymlinks: true });
      binPackages.push(pkg);
    }

    for (const name of listNodeModulesEntries(nmDir)) {
      const fullPath = join(nmDir, name);
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        const rawTarget = readlinkSync(fullPath);
        const resolvedTarget = resolve(dirname(fullPath), rawTarget);
        const targetRel = toPosix(relative(workspaceRoot, resolvedTarget));
        if (!targetRel || targetRel.startsWith('..') || isAbsolute(targetRel)) {
          return null;
        }
        workspaceLinks.push({ pkg, name, target: targetRel });
      } else if (stat.isDirectory()) {
        const cachedPkg = join(subRoot, pkg, 'node_modules', name);
        moveDirectory(fullPath, cachedPkg);
        linkDirectory(cachedPkg, fullPath, platform);
        subPackages.push({ pkg, name });
      }
    }
  }

  const tmpPath = `${statePath}.${process.pid}.tmp`;
  writeFileSync(
    tmpPath,
    JSON.stringify({ version: STATE_VERSION, fingerprint, subPackages, workspaceLinks, binPackages }),
  );
  renameSync(tmpPath, statePath);
  return {
    subPackages: subPackages.length,
    workspaceLinks: workspaceLinks.length,
    binPackages: binPackages.length,
  };
}

export function runBuilderellaInstall({
  workspaceRoot = process.cwd(),
  env = process.env,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  const childEnv = { ...env };
  const cacheDir = childEnv.BELLA_CACHE_PNPM_HOISTED_MODULES_FIXED;

  if (cacheDir) {
    const startedAt = Date.now();
    const packages = discoverWorkspacePackages(workspaceRoot);
    const fingerprint = computeWorkspaceFingerprint(workspaceRoot, packages, platform, arch);

    if (fingerprint) {
      const restored = restoreWarmInstall({ workspaceRoot, cacheDir, fingerprint, platform });
      if (restored) {
        console.log(
          `[builderella-install] warm hoisted cache hit (${restored.subPackages} sub-packages, ` +
            `${restored.workspaceLinks} workspace links in ${Date.now() - startedAt}ms; skipped pnpm install)`,
        );
        return 0;
      }
    }

    rmSync(join(cacheDir, STATE_FILE), { force: true });
    rmSync(join(cacheDir, 'sub'), { recursive: true, force: true });

    const modulesDir = join(cacheDir, 'node_modules');
    mkdirSync(modulesDir, { recursive: true });
    linkDirectory(modulesDir, join(workspaceRoot, 'node_modules'), platform);
    childEnv.npm_config_virtual_store_dir = join(modulesDir, '.pnpm');

    const install = spawnSync('pnpm install --frozen-lockfile', {
      cwd: workspaceRoot,
      env: childEnv,
      shell: true,
      stdio: 'inherit',
    });
    if (install.error) throw install.error;
    const status = install.status ?? 1;
    if (status !== 0) return status;

    if (fingerprint) {
      try {
        const captured = captureWarmInstall({ workspaceRoot, cacheDir, packages, fingerprint, platform });
        if (captured) {
          console.log(
            `[builderella-install] primed warm hoisted cache (${captured.subPackages} sub-packages, ` +
              `${captured.workspaceLinks} workspace links)`,
          );
        }
      } catch (error) {
        console.warn(`[builderella-install] failed to save warm hoisted cache state: ${error?.message ?? error}`);
      }
    }
    return 0;
  }

  const install = spawnSync('pnpm install --frozen-lockfile', {
    cwd: workspaceRoot,
    env: childEnv,
    shell: true,
    stdio: 'inherit',
  });
  if (install.error) throw install.error;
  return install.status ?? 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runBuilderellaInstall();
}

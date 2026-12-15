// Re-save an unchanged image from a trusted successful main baseline. Only the
// revision metadata changes; deployment keeps its exact-SHA artifact contract.
//
// On GitHub Actions, baselines are downloaded from the prior run's artifact via `gh`.
// On Forgejo 15 (Build1), cross-run artifact downloads are not supported by the API
// (`validateRunIDV4` restricts downloads to the active run), so the trusted host
// publisher (`infrastructure/forgejo/production/publish.py`) stages verified
// `publish-images.yml` `refs/heads/main` archives into a bounded, root-owned
// directory mounted read-only into CI slots at `/cache/nessie-ci-verified-images:ro`.
// Before relabelling, this script enforces non-symlink/root-owned/non-writable
// path checks, verifies publisher provenance + SHA-256 + size + retention expiry,
// and re-verifies the baseline run against Forgejo's `/actions/runs/{run_id}` API.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  appendFileSync,
  closeSync,
  constants,
  createReadStream,
  fstatSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  DEFAULT_FORGEJO_IMAGE_MAX_AGE_HOURS,
  resolveActionsHost,
  verifyForgejoBaselineRun,
} from './ci-baseline.mjs';

const COMMIT = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const IMAGE_NAMES = ['app', 'admin', 'web'];
const MAX_METADATA_BYTES = 64 * 1024;

export const DEFAULT_VERIFIED_CACHE_DIR = '/cache/nessie-ci-verified-images';
export const TRUSTED_SCHEMA = 2;
export const TRUSTED_PROVENANCE = 'forgejo-publisher';
export const TRUSTED_REF = 'refs/heads/main';

function validateIdentity({ name, sha, base, runId, repository, archive }) {
  if (!IMAGE_NAMES.includes(name) || !COMMIT.test(sha ?? '')
    || !COMMIT.test(base ?? '') || !/^\d+$/.test(String(runId ?? ''))
    || !/^[\w.-]+\/[\w.-]+$/.test(repository ?? '') || !archive) {
    throw new Error('Invalid unchanged image identity');
  }
}

export function parseLinuxIdMap(mapText, hostId = 0) {
  for (const rawLine of String(mapText ?? '').split('\n')) {
    const parts = rawLine.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const inside = Number(parts[0]);
    const outside = Number(parts[1]);
    const length = Number(parts[2]);
    if (!Number.isFinite(inside) || !Number.isFinite(outside) || !Number.isFinite(length) || length <= 0) {
      continue;
    }
    if (hostId >= outside && hostId < outside + length) {
      return inside + (hostId - outside);
    }
  }
  return null;
}

function defaultReadProc(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

export function resolveExpectedOwnerIds({
  platform = process.platform,
  readProc = defaultReadProc,
} = {}) {
  if (platform === 'win32') {
    return { uid: null, gid: null };
  }
  if (platform !== 'linux') {
    return { uid: 0, gid: 0 };
  }
  const uidMap = readProc('/proc/self/uid_map');
  const gidMap = readProc('/proc/self/gid_map');
  const overflowUidRaw = Number.parseInt(String(readProc('/proc/sys/kernel/overflowuid') ?? '').trim(), 10);
  const overflowGidRaw = Number.parseInt(String(readProc('/proc/sys/kernel/overflowgid') ?? '').trim(), 10);
  const overflowUid = Number.isInteger(overflowUidRaw) ? overflowUidRaw : 65534;
  const overflowGid = Number.isInteger(overflowGidRaw) ? overflowGidRaw : 65534;

  // Inside docker:dind-rootless user namespaces, host UID/GID 0 is unmapped and
  // appears as overflowuid/overflowgid (65534), whereas container-created files
  // appear as UID 0 (mapped to host UID 1000). Never treat unmapped rootless UID 0
  // as host root.
  const mappedUid = uidMap === null ? 0 : parseLinuxIdMap(uidMap, 0);
  const mappedGid = gidMap === null ? 0 : parseLinuxIdMap(gidMap, 0);
  return {
    uid: mappedUid === null ? overflowUid : mappedUid,
    gid: mappedGid === null ? overflowGid : mappedGid,
  };
}

function defaultIsPathWritable(targetPath) {
  try {
    accessSync(targetPath, constants.W_OK);
    return true;
  } catch (error) {
    if (error && (error.code === 'EACCES' || error.code === 'EROFS' || error.code === 'EPERM')) {
      return false;
    }
    return true;
  }
}

export function inspectTrustedPath(targetPath, {
  kind,
  platform = process.platform,
  expectedUid,
  expectedGid,
  checkWritable = defaultIsPathWritable,
} = {}) {
  let lstat;
  try {
    lstat = lstatSync(targetPath);
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
      return { ok: false, reason: 'missing', message: `${targetPath} is absent` };
    }
    return { ok: false, reason: 'unreadable', message: `Cannot stat ${targetPath}: ${error.message}` };
  }

  if (lstat.isSymbolicLink()) {
    return { ok: false, reason: 'symlink', message: `Refusing symlinked verified cache path ${targetPath}` };
  }
  if (kind === 'dir' && !lstat.isDirectory()) {
    return { ok: false, reason: 'not-directory', message: `Refusing non-directory verified cache path ${targetPath}` };
  }
  if (kind === 'file' && !lstat.isFile()) {
    return { ok: false, reason: 'not-file', message: `Refusing non-regular verified cache file ${targetPath}` };
  }

  if (platform !== 'win32') {
    if (expectedUid !== null && expectedUid !== undefined && lstat.uid !== expectedUid) {
      return {
        ok: false,
        reason: 'untrusted-owner',
        message: `Refusing verified cache path ${targetPath} owned by uid ${lstat.uid} (expected ${expectedUid})`,
      };
    }
    if (expectedGid !== null && expectedGid !== undefined && lstat.gid !== expectedGid) {
      return {
        ok: false,
        reason: 'untrusted-owner',
        message: `Refusing verified cache path ${targetPath} owned by gid ${lstat.gid} (expected ${expectedGid})`,
      };
    }
    const mode = lstat.mode & 0o7777;
    if ((mode & 0o022) !== 0) {
      return {
        ok: false,
        reason: 'writable-mode',
        message: `Refusing group/world-writable verified cache path ${targetPath} (mode 0${mode.toString(8)})`,
      };
    }
    if (kind === 'dir' && (mode & 0o1000) !== 0) {
      return {
        ok: false,
        reason: 'sticky-dir',
        message: `Refusing sticky verified cache directory ${targetPath} (mode 0${mode.toString(8)})`,
      };
    }
    if (kind === 'file' && (mode & 0o7000) !== 0) {
      return {
        ok: false,
        reason: 'special-mode',
        message: `Refusing special-mode verified cache file ${targetPath} (mode 0${mode.toString(8)})`,
      };
    }
  }

  if (checkWritable(targetPath)) {
    return {
      ok: false,
      reason: 'writable-path',
      message: `Refusing writable verified cache path ${targetPath}`,
    };
  }

  return { ok: true, lstat };
}

function openTrustedReadOnlyFd(filePath, trustPolicy) {
  const inspected = inspectTrustedPath(filePath, { ...trustPolicy, kind: 'file' });
  if (!inspected.ok) return inspected;

  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  let fd;
  try {
    fd = openSync(filePath, flags);
  } catch (error) {
    if (error && error.code === 'ELOOP') {
      return { ok: false, reason: 'symlink', message: `Refusing symlinked verified cache file ${filePath}` };
    }
    return { ok: false, reason: 'unreadable', message: `Cannot open ${filePath}: ${error.message}` };
  }

  let fstat;
  try {
    fstat = fstatSync(fd);
  } catch (error) {
    closeSync(fd);
    return { ok: false, reason: 'unreadable', message: `Cannot fstat ${filePath}: ${error.message}` };
  }

  const { lstat } = inspected;
  const identityMatches = fstat.isFile()
    && (trustPolicy.platform === 'win32'
      || (fstat.dev === lstat.dev && fstat.ino === lstat.ino
        && fstat.uid === lstat.uid && fstat.gid === lstat.gid
        && fstat.mode === lstat.mode));
  if (!identityMatches) {
    closeSync(fd);
    return { ok: false, reason: 'changed-during-open', message: `Verified cache file ${filePath} changed during open` };
  }
  return { ok: true, fd, fstat };
}

function readTrustedMetadata(metaPath, trustPolicy) {
  const opened = openTrustedReadOnlyFd(metaPath, trustPolicy);
  if (!opened.ok) return opened;
  const { fd, fstat } = opened;
  try {
    if (fstat.size <= 0 || fstat.size > MAX_METADATA_BYTES) {
      return { ok: false, reason: 'invalid-metadata', message: `Unexpected metadata size for ${metaPath}` };
    }
    const raw = readFileSync(fd, 'utf8');
    return { ok: true, meta: JSON.parse(raw) };
  } catch (error) {
    return { ok: false, reason: 'invalid-metadata', message: `Unreadable metadata ${metaPath}: ${error.message}` };
  } finally {
    closeSync(fd);
  }
}

async function verifyTrustedArchive(tarPath, { expectedSha256, expectedSize }, trustPolicy) {
  const opened = openTrustedReadOnlyFd(tarPath, trustPolicy);
  if (!opened.ok) return opened;
  const { fd, fstat } = opened;
  if (fstat.size !== expectedSize) {
    closeSync(fd);
    return {
      ok: false,
      reason: 'size-mismatch',
      message: `Verified archive ${tarPath} size ${fstat.size} does not match metadata size ${expectedSize}`,
    };
  }
  const hash = createHash('sha256');
  let bytesRead = 0;
  try {
    await new Promise((resolvePromise, rejectPromise) => {
      const stream = createReadStream(null, { fd, autoClose: true });
      stream.on('data', (chunk) => {
        bytesRead += chunk.length;
        hash.update(chunk);
      });
      stream.on('error', rejectPromise);
      stream.on('end', resolvePromise);
    });
  } catch (error) {
    return { ok: false, reason: 'unreadable', message: `Failed reading ${tarPath}: ${error.message}` };
  }
  if (bytesRead !== expectedSize) {
    return {
      ok: false,
      reason: 'size-mismatch',
      message: `Verified archive ${tarPath} byte count ${bytesRead} does not match metadata size ${expectedSize}`,
    };
  }
  const actualSha256 = hash.digest('hex');
  if (actualSha256 !== expectedSha256) {
    return {
      ok: false,
      reason: 'checksum-mismatch',
      message: `Verified archive ${tarPath} failed SHA-256 verification`,
    };
  }
  return { ok: true };
}

export function relabelImage({ name, sha, base, sourceArchive, archive }, { docker }) {
  docker(['load', '--input', sourceArchive]);
  const source = `nessie-ci-${name}:${base}`;
  const [image] = JSON.parse(docker(['image', 'inspect', source]));
  if (image?.Config?.Labels?.['org.opencontainers.image.revision'] !== base) {
    throw new Error('Unchanged CI image revision does not match the verified baseline');
  }
  // A metadata-only Docker build: no source checkout, install or compiler.
  docker(['build', '--pull=false', '--tag', `nessie-ci-${name}:${sha}`, '-'],
    `FROM ${source}\nLABEL org.opencontainers.image.revision=${sha}\n`);
  docker(['save', '--output', archive, `nessie-ci-${name}:${sha}`]);
}

export function reuseImage({ name, sha, base, runId, repository, archive }, { gh, docker }) {
  validateIdentity({ name, sha, base, runId, repository, archive });
  const artifacts = JSON.parse(gh(['api', `repos/${repository}/actions/runs/${runId}/artifacts?per_page=100`]));
  if (!artifacts.artifacts.some((item) => item.name === `production-image-${name}` && !item.expired)) {
    return false; // Retention removed it: this CI run must build a fresh image.
  }
  const directory = mkdtempSync(join(tmpdir(), 'nessie-image-reuse-'));
  try {
    gh(['run', 'download', String(runId), '--repo', repository, '--name', `production-image-${name}`,
      '--dir', directory]);
    relabelImage({ name, sha, base, sourceArchive: join(directory, 'image.tar'), archive }, { docker });
    return true;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function reuseForgejoImage({
  name,
  sha,
  base,
  runId,
  repository,
  archive,
  cacheDir = DEFAULT_VERIFIED_CACHE_DIR,
  apiBase,
  token,
  workflow = 'publish-images.yml',
  maxAgeMs = DEFAULT_FORGEJO_IMAGE_MAX_AGE_HOURS * 3_600_000,
  now = Date.now(),
}, {
  docker,
  fetchImpl = fetch,
  log = (message) => process.stderr.write(`${message}\n`),
  platform = process.platform,
  expectedOwner = resolveExpectedOwnerIds({ platform }),
  checkWritable = defaultIsPathWritable,
}) {
  validateIdentity({ name, sha, base, runId, repository, archive });
  const trustPolicy = {
    platform,
    expectedUid: expectedOwner?.uid ?? null,
    expectedGid: expectedOwner?.gid ?? null,
    checkWritable,
  };

  const rootCheck = inspectTrustedPath(cacheDir, { ...trustPolicy, kind: 'dir' });
  if (!rootCheck.ok) {
    log(`Verified reuse cache unavailable (${rootCheck.message}); rebuilding ${name}`);
    return false;
  }

  const dir = join(cacheDir, name);
  const dirCheck = inspectTrustedPath(dir, { ...trustPolicy, kind: 'dir' });
  if (!dirCheck.ok) {
    log(`Verified reuse image directory unavailable (${dirCheck.message}); rebuilding ${name}`);
    return false;
  }

  const key = `${runId}-${base}`;
  const metaPath = join(dir, `${key}.json`);
  const tarPath = join(dir, `${key}.tar`);

  const metaResult = readTrustedMetadata(metaPath, trustPolicy);
  if (!metaResult.ok) {
    log(`Verified baseline metadata ${key} unavailable (${metaResult.message}); rebuilding ${name}`);
    return false;
  }
  const { meta } = metaResult;

  if (meta?.schema !== TRUSTED_SCHEMA
    || meta.provenance !== TRUSTED_PROVENANCE
    || String(meta.repository ?? '').toLowerCase() !== repository.toLowerCase()
    || meta.workflow !== workflow
    || meta.ref !== TRUSTED_REF
    || meta.name !== name
    || meta.sha !== base
    || String(meta.runId) !== String(runId)
    || !SHA256.test(meta.sha256 ?? '')
    || !Number.isSafeInteger(meta.size)
    || meta.size <= 0) {
    log(`Verified baseline metadata ${key} does not match expected publisher provenance; rebuilding ${name}`);
    return false;
  }

  const savedMs = Date.parse(meta.savedAt ?? '');
  const expiresMs = Date.parse(meta.expiresAt ?? '');
  if (!Number.isFinite(savedMs) || !Number.isFinite(expiresMs)
    || expiresMs <= savedMs || now >= expiresMs || (now - savedMs) > maxAgeMs) {
    log(`Verified baseline archive ${key} has expired; rebuilding ${name}`);
    return false;
  }

  const tarInspect = inspectTrustedPath(tarPath, { ...trustPolicy, kind: 'file' });
  if (!tarInspect.ok) {
    log(`Verified baseline archive ${key} unavailable (${tarInspect.message}); rebuilding ${name}`);
    return false;
  }

  const verified = await verifyForgejoBaselineRun({
    apiBase,
    token,
    repository,
    workflow,
    runId,
    base,
    maxAgeMs,
    now,
    fetchImpl,
  });
  if (!verified.ok) {
    if (verified.reason === 'untrusted') {
      throw new Error(verified.message);
    }
    log(`Forgejo baseline run ${runId} unavailable for reuse (${verified.message}); rebuilding ${name}`);
    return false;
  }

  const archiveCheck = await verifyTrustedArchive(tarPath, {
    expectedSha256: meta.sha256,
    expectedSize: meta.size,
  }, trustPolicy);
  if (!archiveCheck.ok) {
    log(`Verified baseline archive ${key} rejected (${archiveCheck.message}); rebuilding ${name}`);
    return false;
  }

  relabelImage({ name, sha, base, sourceArchive: tarPath, archive }, { docker });
  return true;
}

function runDocker(args, input) {
  const result = spawnSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] });
  if (result.error || result.status !== 0) throw new Error(`docker ${args[0]} failed`);
  return result.stdout;
}

async function main() {
  if (process.argv.includes('--save')) {
    throw new Error(
      'Runner-side reusable image saving has been removed; production/publish.py seeds the read-only verified cache on build-1.',
    );
  }

  const host = resolveActionsHost(process.env);
  const maxAgeHours = Number(process.env.IMAGE_REUSE_MAX_AGE_HOURS || DEFAULT_FORGEJO_IMAGE_MAX_AGE_HOURS);
  const maxAgeMs = (Number.isFinite(maxAgeHours) && maxAgeHours > 0
    ? maxAgeHours
    : DEFAULT_FORGEJO_IMAGE_MAX_AGE_HOURS) * 3_600_000;

  let reused;
  if (host.provider === 'forgejo') {
    reused = await reuseForgejoImage({
      name: process.env.IMAGE_NAME,
      sha: process.env.GITHUB_SHA,
      base: process.env.IMAGE_BASE,
      runId: process.env.IMAGE_BASE_RUN_ID,
      repository: process.env.GITHUB_REPOSITORY,
      archive: process.env.IMAGE_ARCHIVE,
      cacheDir: process.env.IMAGE_REUSE_CACHE_DIR || DEFAULT_VERIFIED_CACHE_DIR,
      apiBase: host.apiBase,
      token: host.token,
      workflow: process.env.CI_SCOPE_WORKFLOW || 'publish-images.yml',
      maxAgeMs,
    }, { docker: runDocker });
  } else {
    reused = reuseImage({
      name: process.env.IMAGE_NAME,
      sha: process.env.GITHUB_SHA,
      base: process.env.IMAGE_BASE,
      runId: process.env.IMAGE_BASE_RUN_ID,
      repository: process.env.GITHUB_REPOSITORY,
      archive: process.env.IMAGE_ARCHIVE,
    }, {
      gh: (args) => execFileSync('gh', args, { encoding: 'utf8' }),
      docker: runDocker,
    });
  }

  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `reused=${reused}\n`);
  }
  console.log(reused ? 'Reused verified unchanged image; updated revision metadata only'
    : 'Verified baseline artifact unavailable; rebuilding this image');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}

#!/usr/bin/env node
// Plans and stamps host-NVMe BuildKit local caches for `publish-images.yml`.
//
// Why this exists:
// - `Dockerfile.{app,admin,web}` only have expensive reusable BuildKit layers up
//   through their dependency/base stages (`apt-get`, `pnpm install`,
//   `prisma generate`, and `nginx:alpine` config). Downstream workspace builds
//   already hit `/cache/nessie-ci/turbo` on host NVMe in seconds, and final
//   app/admin/web layers change on every commit.
// - Unconditionally passing `cache-to=type=local,mode=max` on source-only merges
//   re-exports ~1.0–1.2 GiB of unchanged blobs and dead commit-specific layers
//   on every run (47–105s export + 31–41s rotation in Build1 runs #3000/#3007).
// - When the active host cache already has `index.json` and a matching base-layer
//   fingerprint (`.nessie-base-key`), we keep `cache-from` and omit `cache-to`.
// - When a refresh is needed, multi-stage `admin`/`web` export uncompressed
//   builder layers (faster NVMe import, while `outputs` keeps final `image.tar`
//   100% standard `tar+gzip`), and single-stage `app` exports `gzip` level 1 so
//   its final `image.tar` stays standard `tar+gzip` without bloating.
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SUPPORTED_IMAGES = new Set(['app', 'admin', 'web'])
export const STAMP_FILENAME = '.nessie-base-key'
export const CACHE_FORMAT_VERSION = 'v2'

const MANIFEST_FILENAMES = new Set(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'])
const SKIP_DIRS = new Set(['.git', 'node_modules', '.turbo', '.artifacts', '.worktrees'])

const IMAGE_CONFIG = {
  app: {
    multiStage: false,
    cacheCompression: 'compression=gzip,compression-level=1',
    extraFiles: ['infrastructure/docker/Dockerfile.app'],
    extraDirs: ['api/prisma'],
  },
  admin: {
    multiStage: true,
    cacheCompression: 'compression=uncompressed,force-compression=true',
    extraFiles: [
      'infrastructure/docker/Dockerfile.admin',
      'infrastructure/docker/admin-nginx.conf',
      'infrastructure/docker/publish-admin-archive.sh',
      'infrastructure/docker/number-admin-release.sh',
    ],
    extraDirs: ['api/prisma', 'infrastructure/docker/native-links'],
  },
  web: {
    multiStage: true,
    cacheCompression: 'compression=uncompressed,force-compression=true',
    extraFiles: [
      'infrastructure/docker/Dockerfile.web',
      'infrastructure/docker/web-nginx.conf',
    ],
    extraDirs: ['infrastructure/docker/native-links'],
  },
}

function assertValidImage(imageName) {
  if (!SUPPORTED_IMAGES.has(imageName)) {
    throw new Error(`Unsupported production image: ${imageName}`)
  }
}

export function imageOutputSpec(imageName, destination) {
  assertValidImage(imageName)
  if (!destination) throw new Error('destination is required')
  // Multi-stage images (`admin`, `web`) use uncompressed local builder caches
  // and force gzip level 1 on their thin nginx final image so exported layers
  // remain 100% standard `tar+gzip`. Single-stage `app` reuses cached gzip
  // layers without recompressing them.
  const base = `type=docker,dest=${destination},compression=gzip,compression-level=1`
  return IMAGE_CONFIG[imageName].multiStage ? `${base},force-compression=true` : base
}

function collectManifestInputs(repoRoot, currentDir, relParts, results) {
  const depth = relParts.length
  if (depth >= 4) return
  let entries
  try {
    entries = readdirSync(currentDir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      collectManifestInputs(repoRoot, join(currentDir, entry.name), [...relParts, entry.name], results)
      continue
    }
    if (!entry.isFile()) continue
    const relPath = posix.join(...relParts, entry.name)
    const isManifest = MANIFEST_FILENAMES.has(entry.name)
    const isPrivateTokenHelper = relPath === 'scripts/with-private-package-tokens.sh'
    const isPatch = relParts.includes('patches')
    if (isManifest || isPrivateTokenHelper || isPatch) {
      results.add(relPath)
    }
  }
}

function collectDirectoryFiles(repoRoot, relDir, results) {
  const absDir = resolve(repoRoot, relDir)
  if (!existsSync(absDir)) return
  const stack = [[absDir, relDir]]
  while (stack.length > 0) {
    const [dir, prefix] = stack.pop()
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue
        stack.push([join(dir, entry.name), posix.join(prefix, entry.name)])
      } else if (entry.isFile()) {
        results.add(posix.join(prefix, entry.name))
      }
    }
  }
}

export function listBaseCacheInputFiles(imageName, repoRoot) {
  assertValidImage(imageName)
  const root = resolve(repoRoot)
  const files = new Set()
  collectManifestInputs(root, root, [], files)
  const cfg = IMAGE_CONFIG[imageName]
  for (const rel of cfg.extraFiles) {
    const abs = resolve(root, rel)
    if (existsSync(abs) && statSync(abs).isFile()) files.add(rel)
  }
  for (const relDir of cfg.extraDirs) {
    collectDirectoryFiles(root, relDir, files)
  }
  return [...files].sort()
}

export function computeBaseCacheKey({ imageName, repoRoot }) {
  assertValidImage(imageName)
  const root = resolve(repoRoot)
  const cfg = IMAGE_CONFIG[imageName]
  const files = listBaseCacheInputFiles(imageName, root)
  const hash = createHash('sha256')
  hash.update(`format:${CACHE_FORMAT_VERSION}\n`)
  hash.update(`image:${imageName}\n`)
  hash.update(`compression:${cfg.cacheCompression}\n`)
  for (const relPath of files) {
    const fileHash = createHash('sha256').update(readFileSync(resolve(root, relPath))).digest('hex')
    hash.update(`${relPath}\0${fileHash}\n`)
  }
  return hash.digest('hex')
}

export function resolveActiveCacheDir(cacheDir) {
  // Support both PR #108's `$cacheDir/current` layout and the legacy `$cacheDir` layout.
  const currentDir = join(cacheDir, 'current')
  if (existsSync(join(currentDir, 'index.json'))) return currentDir
  if (existsSync(join(cacheDir, 'index.json'))) return cacheDir
  return null
}

export function readStampedBaseKey(activeDir) {
  if (!activeDir) return null
  const stampPath = join(activeDir, STAMP_FILENAME)
  if (!existsSync(stampPath)) return null
  try {
    const value = readFileSync(stampPath, 'utf8').trim()
    return /^[a-f0-9]{64}$/.test(value) ? value : null
  } catch {
    return null
  }
}

export function planLocalBuildkitCache({ imageName, cacheRoot, repoRoot, imageDestination }) {
  assertValidImage(imageName)
  const root = resolve(cacheRoot)
  const cacheDir = join(root, `buildx-${imageName}`)
  mkdirSync(cacheDir, { recursive: true })
  const baseKey = computeBaseCacheKey({ imageName, repoRoot })
  const activeDir = resolveActiveCacheDir(cacheDir)
  const stampedKey = readStampedBaseKey(activeDir)
  const cacheFrom = activeDir ? `type=local,src=${activeDir}` : ''
  const cacheHit = Boolean(activeDir && stampedKey === baseKey)
  let exportDir = ''
  let cacheTo = ''
  if (!cacheHit) {
    exportDir = mkdtempSync(join(root, `buildx-${imageName}-new-`))
    cacheTo = `type=local,dest=${exportDir},mode=max,${IMAGE_CONFIG[imageName].cacheCompression},ignore-error=true`
  }
  return {
    directory: cacheDir,
    activeDir: activeDir ?? '',
    baseKey,
    cacheHit,
    exportDirectory: exportDir,
    cacheFrom,
    cacheTo,
    imageOutput: imageDestination ? imageOutputSpec(imageName, imageDestination) : '',
  }
}

export function stampExportedCache({ exportDir, baseKey }) {
  if (!exportDir || !baseKey || !/^[a-f0-9]{64}$/.test(baseKey)) return false
  if (!existsSync(join(exportDir, 'index.json'))) return false
  writeFileSync(join(exportDir, STAMP_FILENAME), `${baseKey}\n`, 'utf8')
  return true
}

function writeOutputs(pairs) {
  const lines = Object.entries(pairs).map(([k, v]) => `${k}=${v}`).join('\n') + '\n'
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, lines, 'utf8')
  } else {
    process.stdout.write(lines)
  }
}

function runCli() {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'prepare') {
    const [imageName, cacheRoot, imageDestination] = args
    const plan = planLocalBuildkitCache({
      imageName,
      cacheRoot,
      repoRoot: process.cwd(),
      imageDestination,
    })
    writeOutputs({
      directory: plan.directory,
      export_directory: plan.exportDirectory,
      base_key: plan.baseKey,
      cache_hit: String(plan.cacheHit),
      cache_from: plan.cacheFrom,
      cache_to: plan.cacheTo,
      image_output: plan.imageOutput,
    })
    process.stderr.write(
      `BuildKit local cache (${imageName}): ${plan.cacheHit ? 'warm base-key hit; skipping cache-to export' : `refreshing cache (${IMAGE_CONFIG[imageName].cacheCompression})`}\n`,
    )
    return
  }
  if (command === 'output-spec') {
    const [imageName, imageDestination] = args
    writeOutputs({ image_output: imageOutputSpec(imageName, imageDestination) })
    return
  }
  if (command === 'stamp') {
    const [exportDir, baseKey] = args
    const stamped = stampExportedCache({ exportDir, baseKey })
    process.stderr.write(`BuildKit local cache stamp: ${stamped ? 'written' : 'skipped'}\n`)
    return
  }
  throw new Error('Usage: node scripts/buildkit-local-cache.mjs <prepare|output-spec|stamp> ...')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli()
}

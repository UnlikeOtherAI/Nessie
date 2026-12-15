import { spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Root `node_modules` entries that must stay real/local inside each CI job's
 * workspace instead of being symlinked into the shared host NVMe store:
 * - `@nessie` / `@unlikeotherai`: workspace packages with relative `../packages/*` links
 * - `@prisma`: must live beside the job's own writable `node_modules/.prisma`
 * - `.prisma` / `.cache` / `.vite` / `.tmp`: per-job generated or scratch directories
 */
export const LOCAL_ROOT_ENTRIES = new Set([
  '@nessie',
  '@unlikeotherai',
  '@prisma',
  '.prisma',
  '.cache',
  '.vite',
  '.tmp',
])

const LOCAL_TAR_ROOT_DIRS = ['node_modules/@nessie', 'node_modules/@unlikeotherai', 'node_modules/@prisma']
const EPHEMERAL_ROOT_DIRS = ['.prisma', '.cache', '.vite', '.tmp']
const ENTRY_PREFIX = 'unpacked-v2-'

function pathExists(target) {
  try {
    lstatSync(target)
    return true
  } catch {
    return false
  }
}

function runCommand(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} exited with status ${result.status}`)
  }
}

export function restoreWorkspace({ cacheDir, key, workspaceRoot = process.cwd() }) {
  const entryDir = join(resolve(cacheDir), `${ENTRY_PREFIX}${key}`)
  const readyFile = join(entryDir, '.ready')
  const sharedNodeModules = join(entryDir, 'node_modules')
  if (!existsSync(readyFile) || !existsSync(sharedNodeModules)) {
    return { hit: false, linkedCount: 0 }
  }

  const localTar = join(entryDir, 'local.tar')
  if (existsSync(localTar) && statSync(localTar).size > 0) {
    runCommand('tar', ['-xf', localTar], workspaceRoot)
  }

  const targetNodeModules = join(workspaceRoot, 'node_modules')
  mkdirSync(targetNodeModules, { recursive: true })

  let linkedCount = 0
  for (const name of readdirSync(sharedNodeModules)) {
    if (LOCAL_ROOT_ENTRIES.has(name)) continue
    const dest = join(targetNodeModules, name)
    if (pathExists(dest)) continue
    symlinkSync(join(sharedNodeModules, name), dest)
    linkedCount += 1
  }

  return { hit: true, linkedCount }
}

export function pruneOldEntries(cacheDir, keep = 2) {
  const resolved = resolve(cacheDir)
  if (!existsSync(resolved)) return
  const entries = readdirSync(resolved)
    .filter(name => name.startsWith(ENTRY_PREFIX))
    .map(name => {
      const fullPath = join(resolved, name)
      try {
        return { name, fullPath, mtimeMs: statSync(fullPath).mtimeMs }
      } catch {
        return null
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)

  for (const stale of entries.slice(keep)) {
    rmSync(stale.fullPath, { recursive: true, force: true })
  }

  // Clean up legacy monolithic ws-*.tar archives once unpacked-v2 is active.
  for (const name of readdirSync(resolved)) {
    if (name.startsWith('ws-') && name.endsWith('.tar')) {
      rmSync(join(resolved, name), { force: true })
    }
  }
}

export function saveWorkspace({ cacheDir, key, workspaceRoot = process.cwd(), paths = [] }) {
  const resolvedCache = resolve(cacheDir)
  mkdirSync(resolvedCache, { recursive: true })
  const entryDir = join(resolvedCache, `${ENTRY_PREFIX}${key}`)
  if (existsSync(join(entryDir, '.ready'))) {
    return { saved: false, reason: 'already-present' }
  }

  const rootNodeModules = join(workspaceRoot, 'node_modules')
  if (!existsSync(rootNodeModules)) {
    return { saved: false, reason: 'missing-node-modules' }
  }

  const tmpDir = join(resolvedCache, `.tmp-${ENTRY_PREFIX}${key}-${process.pid}`)
  rmSync(tmpDir, { recursive: true, force: true })
  mkdirSync(tmpDir, { recursive: true })

  try {
    if (process.platform === 'win32') {
      cpSync(rootNodeModules, join(tmpDir, 'node_modules'), { recursive: true, verbatimSymlinks: true })
    } else {
      runCommand('cp', ['-a', rootNodeModules, join(tmpDir, 'node_modules')], workspaceRoot)
    }
    for (const name of EPHEMERAL_ROOT_DIRS) {
      rmSync(join(tmpDir, 'node_modules', name), { recursive: true, force: true })
    }

    const localPaths = [
      ...paths
        .map(p => p.trim())
        .filter(p => p && p !== 'node_modules' && pathExists(join(workspaceRoot, p))),
      ...LOCAL_TAR_ROOT_DIRS.filter(p => pathExists(join(workspaceRoot, p))),
    ]

    if (localPaths.length > 0) {
      runCommand('tar', ['-cf', join(tmpDir, 'local.tar'), ...localPaths], workspaceRoot)
    }

    writeFileSync(join(tmpDir, '.ready'), `${new Date().toISOString()}\n`)
    try {
      renameSync(tmpDir, entryDir)
    } catch {
      // Another parallel job won the race and published the exact same key.
      rmSync(tmpDir, { recursive: true, force: true })
      if (existsSync(join(entryDir, '.ready'))) {
        return { saved: false, reason: 'raced-with-peer' }
      }
      throw new Error(`Failed to promote ${tmpDir} to ${entryDir}`)
    }

    pruneOldEntries(resolvedCache, 2)
    return { saved: true, localCount: localPaths.length }
  } catch (error) {
    rmSync(tmpDir, { recursive: true, force: true })
    throw error
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, cacheDir, key] = process.argv.slice(2)
  if (command === 'restore') {
    const result = restoreWorkspace({ cacheDir, key })
    if (!result.hit) process.exit(1)
    console.log(
      `Restored workspace node_modules via host NVMe symlinks (${key.slice(0, 12)}, ${result.linkedCount} linked)`,
    )
  } else if (command === 'save') {
    const paths = (process.env.WS_PATHS ?? '').split('\n')
    const result = saveWorkspace({ cacheDir, key, paths })
    if (result.saved) {
      console.log(
        `Saved unpacked workspace node_modules to host NVMe (${key.slice(0, 12)}, ${result.localCount} local entries)`,
      )
    }
  } else {
    console.error('Usage: host-nvme-cache.mjs <restore|save> <cacheDir> <key>')
    process.exit(2)
  }
}

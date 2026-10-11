import { open, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { assertOwnerOnlyStatePath, ensureOwnerOnlyStateDirectory } from './state-security.js'
const STATE_MUTATION_LOCK_FILE = 'executor-state-mutation.lock'

/**
 * Owner-only proof is host-shaped — POSIX mode bits, a Windows DACL — and lives
 * in one place so the state file and the daemon lease cannot disagree about
 * what private means.
 */
export const assertOwnerOnly = async (path: string, expectedKind: 'directory' | 'file'): Promise<void> => {
  await assertOwnerOnlyStatePath(path, expectedKind)
}

export const assertSecureDirectory = async (stateDir: string): Promise<void> => {
  await ensureOwnerOnlyStateDirectory(stateDir)
}

export const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT'

export const removeOwnerOnlyFile = async (path: string): Promise<void> => {
  try {
    await assertOwnerOnly(path, 'file')
    await unlink(path)
  } catch (error) {
    if (!missing(error)) throw error
  }
}

export const withStateMutationLock = async <T>(stateDir: string, mutate: () => Promise<T>): Promise<T> => {
  const lockPath = resolve(stateDir, STATE_MUTATION_LOCK_FILE)
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(lockPath, 'wx', 0o600)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error('Executor state is already being updated. Try again when that update finishes.')
    }
    throw error
  }
  try {
    await handle.writeFile(`${String(process.pid)}\n`, 'utf8')
    await handle.sync()
    await assertOwnerOnly(lockPath, 'file')
    return await mutate()
  } finally {
    await handle.close().catch(() => undefined)
    await unlink(lockPath).catch(() => undefined)
  }
}

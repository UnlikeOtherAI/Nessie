import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, linkSync, lstatSync,
  mkdirSync, openSync, readdirSync, readSync, unlinkSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { homedir } from 'node:os'
import { assertPlainPath, writePrivateFile } from './local-private-state.js'

const hashFile = (path: string): string => {
  const hash = createHash('sha256')
  const fd = openSync(path, 'r')
  const buffer = Buffer.alloc(64 * 1024)
  try {
    let length: number
    while ((length = readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, length))
    return hash.digest('hex')
  } finally { closeSync(fd) }
}

export const assertExternalStorage = (storage: string, checkout: string): void => {
  const child = relative(resolve(checkout), resolve(storage))
  if (!child || (!child.startsWith('..') && !isAbsolute(child))) {
    throw new Error('Local storage must be outside the checkout. Set NESSIE_STORAGE_LOCAL_PATH to a durable directory.')
  }
  assertPlainPath(storage)
}

/** Explicit, retryable copy. Originals remain intact; publication never replaces a blob. */
export const migrateLocalStorage = (source: string, destination: string): number => {
  source = resolve(source)
  destination = resolve(destination)
  assertPlainPath(source)
  assertPlainPath(destination)
  for (const [parent, child] of [[source, destination], [destination, source]] as const) {
    const subpath = relative(parent, child)
    if (!subpath || (!subpath.startsWith('..') && !isAbsolute(subpath))) {
      throw new Error('Source and destination storage directories must not overlap.')
    }
  }
  if (!existsSync(source)) return 0
  let copied = 0
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const from = resolve(directory, entry.name)
      const to = resolve(destination, relative(source, from))
      assertPlainPath(from)
      assertPlainPath(to)
      if (entry.isDirectory()) { visit(from); continue }
      if (!entry.isFile()) throw new Error('Storage migration refuses links and special files.')
      const sourceHash = hashFile(from)
      if (existsSync(to)) {
        if (!lstatSync(to).isFile() || hashFile(to) !== sourceHash) {
          throw new Error('Storage migration found different bytes at an existing destination. Originals were preserved.')
        }
        continue
      }
      mkdirSync(dirname(to), { recursive: true })
      // Stage outside the blob namespace; interrupted copies cannot look like uploads.
      const stageDir = resolve(destination, '.nessie-migration')
      assertPlainPath(stageDir)
      mkdirSync(stageDir, { recursive: true, mode: 0o700 })
      const temporary = resolve(stageDir, randomBytes(16).toString('hex'))
      try {
        copyFileSync(from, temporary, 1)
        // Windows flushes require a writable handle. This opens only our staged
        // copy, never the retained original. Clear an inherited read-only bit
        // on that copy without changing source permissions or truncating bytes.
        if (process.platform === 'win32') chmodSync(temporary, 0o600)
        const fd = openSync(temporary, process.platform === 'win32' ? 'r+' : 'r')
        try { fsyncSync(fd) } finally { closeSync(fd) }
        if (hashFile(temporary) !== sourceHash || hashFile(from) !== sourceHash) {
          throw new Error('A source upload changed during migration. Stop the writer and retry.')
        }
        try { linkSync(temporary, to); copied += 1 } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || hashFile(to) !== sourceHash) throw error
        }
      } finally { if (existsSync(temporary)) unlinkSync(temporary) }
    }
  }
  visit(source)
  return copied
}

/** A completed automatic copy must not resurrect uploads deleted in the new store. */
export const migrateLegacyStorageOnce = (
  source: string,
  destination: string,
  receipts = resolve(homedir(), '.nessie', 'storage-migrations'),
): number => {
  const id = createHash('sha256').update(JSON.stringify([resolve(source), resolve(destination)])).digest('hex')
  const receipt = resolve(receipts, `${id}.json`)
  assertPlainPath(receipt)
  if (existsSync(receipt)) return 0
  const copied = migrateLocalStorage(source, destination)
  try { writePrivateFile(receipt, JSON.stringify({ version: 1, completed: true }), true) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  return copied
}

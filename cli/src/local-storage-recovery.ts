import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, link, lstat, mkdir, readdir, realpath, unlink } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { constants } from 'node:fs'

const digest = async (path: string): Promise<string> => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

const inspect = async (path: string) => {
  try { return await lstat(path) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** Recover one old checkout's files. Keep originals; atomically publish complete
 * copies so another launcher or an existing blob can never be overwritten. */
export const recoverLocalUploads = async (legacy: string, target: string): Promise<void> => {
  const source = await inspect(legacy)
  if (!source) return
  if (!source.isDirectory()) throw new Error('Legacy upload storage must be a directory.')
  const from = await realpath(legacy)
  const to = resolve(target)
  if (from === to) return
  if (to.startsWith(from + sep) || from.startsWith(to + sep)) {
    throw new Error('Legacy and destination upload directories must be separate.')
  }
  const copy = async (oldDir: string, newDir: string): Promise<void> => {
    await mkdir(newDir, { recursive: true })
    if (!(await lstat(newDir)).isDirectory()) throw new Error('Upload recovery encountered a linked destination.')
    for (const entry of await readdir(oldDir, { withFileTypes: true })) {
      const oldFile = join(oldDir, entry.name)
      const newFile = join(newDir, entry.name)
      if (entry.isDirectory()) {
        await copy(oldFile, newFile)
        continue
      }
      if (!entry.isFile()) throw new Error('Upload recovery encountered a non-regular source file.')
      if (!(await inspect(newFile))) {
        const temporary = join(dirname(newFile), '.nessie-recovery-' + randomUUID())
        await copyFile(oldFile, temporary, constants.COPYFILE_EXCL)
        try {
          await link(temporary, newFile)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        } finally {
          await unlink(temporary)
        }
      }
      if (!(await lstat(newFile)).isFile() || await digest(oldFile) !== await digest(newFile)) {
        throw new Error(`Upload recovery found conflicting bytes for ${basename(oldFile)}. Both copies were preserved.`)
      }
    }
  }
  await mkdir(to, { recursive: true })
  const actual = await realpath(to)
  if (actual === from) return
  if (actual.startsWith(from + sep) || from.startsWith(actual + sep)) {
    throw new Error('Legacy and destination upload directories must be separate.')
  }
  await copy(from, actual)
}

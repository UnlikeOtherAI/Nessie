import { randomUUID } from 'node:crypto'
import { open, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import { FinanceCashError } from '../finance-cash/values.js'
import ZipStream from 'zip-stream'

// Bound aggregate temporary storage across concurrent accountant downloads in this API process.
const spoolBudget = 4 * 1024 ** 3
// eslint-disable-next-line no-restricted-syntax -- Counts only temporary descriptors owned by this process.
let reserved = 0

export type AddMember = (name: string, bytes: Buffer) => Promise<void>

/** The anonymous file survives only while its handle is open, including when the server exits. */
export async function withAccountantArchive<T>(
  work: (add: AddMember, finish: () => Promise<{ size: number; openStream: () => Readable }>) => Promise<T>,
  signal?: AbortSignal,
) {
  const filename = join(tmpdir(), 'finance-' + randomUUID())
  const file = await open(filename, 'wx+', 0o600)
  let occupied = 0
  try {
    await unlink(filename)
    const zip = new ZipStream()
    const writing = pipeline(zip, async chunks => {
      for await (const bytes of chunks) {
        signal?.throwIfAborted()
        if (reserved + bytes.length > spoolBudget) throw new FinanceCashError('storage_quota')
        reserved += bytes.length
        occupied += bytes.length
        await file.writeFile(bytes)
      }
    })
    // The sink may fail while a source lookup is still in progress.
    void writing.catch(() => {})
    let writeError: unknown
    const add: AddMember = async (name, bytes) => {
      signal?.throwIfAborted()
      if (writeError) throw writeError
      await Promise.race([writing, new Promise<void>((resolve, reject) => {
        zip.entry(bytes, { name, date: new Date('2000-01-01T00:00:00Z') }, error => error ? reject(error) : resolve())
      })]).catch(error => { writeError = error; throw error })
    }
    try {
      return await work(add, async () => {
        signal?.throwIfAborted()
        if (writeError) throw writeError
        zip.finalize()
        await writing
        return { size: (await file.stat()).size, openStream: () => file.createReadStream({ start: 0 }) }
      })
    } finally {
      zip.destroy()
      await writing.catch(() => {})
    }
  } finally {
    try { await file.close() } finally { reserved -= occupied }
  }
}

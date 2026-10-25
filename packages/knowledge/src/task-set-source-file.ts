import { createWriteStream } from 'node:fs'
import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { TASK_SET_SOURCE_LIMITS, TaskSetSourceError } from './task-set-records.js'

/** Scratch copies are disposable and outside all checkouts; FileService owns the durable bytes. */
export async function* withTaskSetSourceFile<T>(
  stream: Readable, read: (path: string) => AsyncGenerator<T>,
): AsyncGenerator<T> {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-task-source-'))
  try {
    const path = join(directory, 'source')
    const bounded = Readable.from((async function* () {
      let bytes = 0
      for await (const chunk of stream) {
        const value = Buffer.from(chunk as Uint8Array)
        bytes += value.length
        if (bytes > TASK_SET_SOURCE_LIMITS.bytes) {
          throw new TaskSetSourceError('input_too_large', 'The source exceeds the source byte limit.')
        }
        yield value
      }
    })())
    await pipeline(bounded, createWriteStream(path, { mode: 0o600, flags: 'wx' }))
    yield* read(path)
  } finally {
    stream.destroy()
    await rm(directory, { recursive: true, force: true })
  }
}

/** Read only ZIP metadata, never buffer the source workbook. Refuse ZIP64 and encrypted entries. */
export const assertWorkbookBudget = async (path: string): Promise<void> => {
  const file = await open(path, 'r')
  try {
    const size = (await file.stat()).size
    const tail = Buffer.alloc(Math.min(size, 65_557))
    await file.read(tail, 0, tail.length, size - tail.length)
    let end = tail.length - 22
    while (end >= 0 && tail.readUInt32LE(end) !== 0x06054b50) end--
    if (end < 0) throw new TaskSetSourceError('invalid_input', 'The source is not an XLSX ZIP workbook.')
    const count = tail.readUInt16LE(end + 10)
    const length = tail.readUInt32LE(end + 12)
    const offset = tail.readUInt32LE(end + 16)
    if (count === 0xffff || count > 10_000 || length > 4 * 1024 * 1024 || offset + length > size) {
      throw new TaskSetSourceError('input_too_large', 'The workbook ZIP directory exceeds the supported limits.')
    }
    const directory = Buffer.alloc(length)
    const { bytesRead } = await file.read(directory, 0, length, offset)
    if (bytesRead !== length) throw new TaskSetSourceError('invalid_input', 'The workbook ZIP directory is incomplete.')
    let cursor = 0
    let expanded = 0
    for (let index = 0; index < count; index++) {
      if (cursor + 46 > length || directory.readUInt32LE(cursor) !== 0x02014b50) {
        throw new TaskSetSourceError('invalid_input', 'The workbook ZIP directory is invalid.')
      }
      if ((directory.readUInt16LE(cursor + 8) & 1) !== 0) {
        throw new TaskSetSourceError('invalid_input', 'Encrypted workbooks are not supported.')
      }
      expanded += directory.readUInt32LE(cursor + 24)
      if (expanded > TASK_SET_SOURCE_LIMITS.expandedBytes) {
        throw new TaskSetSourceError('input_too_large', 'The expanded workbook exceeds the source byte limit.')
      }
      cursor += 46 + directory.readUInt16LE(cursor + 28)
        + directory.readUInt16LE(cursor + 30) + directory.readUInt16LE(cursor + 32)
    }
    if (cursor !== length) throw new TaskSetSourceError('invalid_input', 'The workbook ZIP directory is inconsistent.')
  } finally { await file.close() }
}


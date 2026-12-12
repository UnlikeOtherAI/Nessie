import type { Readable } from 'node:stream'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DIRECT_DOCUMENT_READ_MAX_BYTES } from '@nessie/schemas'

/** Enforce the bound against actual stored bytes, as well as attachment metadata. */
export const readDocumentBytes = async (
  stream: Readable, maxBytes = DIRECT_DOCUMENT_READ_MAX_BYTES,
): Promise<Buffer> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of stream) {
    const bytes = Buffer.from(chunk as Uint8Array)
    size += bytes.length
    if (size > maxBytes) {
      stream.destroy()
      throw new Error(`Document exceeds the ${maxBytes / 1024 / 1024} MiB extraction limit.`)
    }
    chunks.push(bytes)
  }
  return Buffer.concat(chunks)
}

/** Private scratch bytes live outside the checkout and are removed after the reader has exited. */
export const withDocumentFile = async <T>(
  stream: Readable, maxBytes: number, consume: (path: string) => Promise<T>, signal?: AbortSignal,
): Promise<T> => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-document-'))
  const path = join(directory, 'source')
  let size = 0
  const bound = new Transform({ transform(chunk: Buffer, _encoding, callback) {
    size += chunk.length
    callback(size > maxBytes ? new Error('Document exceeds the extraction limit.') : null, chunk)
  } })
  try {
    await pipeline(stream, bound, createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal })
    return await consume(path)
  } catch (error) {
    signal?.throwIfAborted()
    throw error
  } finally { await rm(directory, { recursive: true, force: true }) }
}

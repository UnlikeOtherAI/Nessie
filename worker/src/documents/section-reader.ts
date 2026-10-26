import { fork } from 'node:child_process'
import { Readable } from 'node:stream'
import { DOCUMENT_SOURCE_MAX_BYTES } from '@nessie/schemas'
import { withDocumentFile } from './source.js'
import { z } from 'zod'

const Message = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('info'), pages: z.number().int().positive() }),
  z.object({ kind: z.literal('page'), page: z.number().int().positive(), text: z.string(), ocrBytes: z.instanceof(Buffer).optional() }),
  z.object({ kind: z.literal('sections'), sections: z.array(z.object({ text: z.string(), index: z.number().int(),
    start: z.number().int(), end: z.number().int() })).max(20) }),
  z.object({ kind: z.literal('done') }), z.object({ kind: z.literal('error'), error: z.string() }),
])
export type DocumentReaderMessage = z.infer<typeof Message>

/** Backpressure keeps only one native page/batch in flight; each acknowledged batch is durably saved. */
type Input = { filename: string; mime: string; startPage: number; skipSections: number }
  & ({ bytes: Buffer; path?: never } | { path: string; bytes?: never })

export const readDocumentInSections = async (
  input: Input,
  consume: (message: DocumentReaderMessage) => Promise<void>, signal?: AbortSignal,
): Promise<void> => {
  if (input.bytes) return withDocumentFile(Readable.from([input.bytes]), DOCUMENT_SOURCE_MAX_BYTES,
    path => readDocumentInSections({ ...input, bytes: undefined, path }, consume, signal), signal)
  let exited!: Promise<void>
  let stop!: () => void
  try { await new Promise<void>((resolve, reject) => {
  signal?.throwIfAborted()
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const child = fork(new URL(`./section-reader-child.${extension}`, import.meta.url), [], {
    serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: [...process.execArgv.filter(arg => !arg.startsWith('--test')), '--max-old-space-size=512'],
  })
  exited = new Promise(resolveExit => { child.once('exit', () => resolveExit()); child.once('error', () => resolveExit()) })
  stop = () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL') }
  let settled = false
  const fail = (error: unknown): void => { if (!settled) { settled = true; cleanup(); reject(error) } }
  let timer = setTimeout(() => fail(new Error('Document reader timed out. Retry preparation.')), 180_000)
  const aborted = (): void => fail(signal?.reason ?? new Error('Document preparation stopped.'))
  const cleanup = (): void => { clearTimeout(timer); signal?.removeEventListener('abort', aborted); stop() }
  signal?.addEventListener('abort', aborted, { once: true })
  child.once('error', fail)
  child.once('exit', code => fail(new Error(`Document reader stopped before completion (${code}).`)))
  child.on('message', raw => {
    if (settled) return
    clearTimeout(timer)
    timer = setTimeout(() => fail(new Error('Document preparation step timed out. Retry preparation.')), 180_000)
    void (async () => {
      const message = Message.parse(raw)
      if (message.kind === 'error') throw new Error(message.error)
      await consume(message)
      if (settled) return
      if (message.kind === 'done') { settled = true; cleanup(); resolve() }
      else child.send('continue')
    })().catch(fail)
  })
  child.send(input)
  }) } finally { stop?.(); await exited! }
}

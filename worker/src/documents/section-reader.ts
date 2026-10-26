import { fork } from 'node:child_process'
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
export const readDocumentInSections = (
  input: { bytes: Buffer; filename: string; mime: string; startPage: number; skipSections: number },
  consume: (message: DocumentReaderMessage) => Promise<void>, signal?: AbortSignal,
): Promise<void> => new Promise((resolve, reject) => {
  signal?.throwIfAborted()
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const child = fork(new URL(`./section-reader-child.${extension}`, import.meta.url), [], {
    serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: [...process.execArgv.filter(arg => !arg.startsWith('--test')), '--max-old-space-size=512'],
  })
  const fail = (error: unknown): void => { cleanup(); reject(error) }
  let timer = setTimeout(() => fail(new Error('Document reader timed out. Retry preparation.')), 180_000)
  const aborted = (): void => fail(signal?.reason ?? new Error('Document preparation stopped.'))
  const cleanup = (): void => { clearTimeout(timer); signal?.removeEventListener('abort', aborted); child.kill('SIGKILL') }
  signal?.addEventListener('abort', aborted, { once: true })
  child.once('error', fail)
  child.once('exit', code => fail(new Error(`Document reader stopped before completion (${code}).`)))
  child.on('message', raw => {
    clearTimeout(timer)
    timer = setTimeout(() => fail(new Error('Document preparation step timed out. Retry preparation.')), 180_000)
    void (async () => {
      const message = Message.parse(raw)
      if (message.kind === 'error') throw new Error(message.error)
      await consume(message)
      if (message.kind === 'done') { cleanup(); resolve() }
      else child.send('continue')
    })().catch(fail)
  })
  child.send(input)
})

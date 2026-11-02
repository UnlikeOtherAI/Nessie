import { fork } from 'node:child_process'
import { DIRECT_DOCUMENT_READ_MAX_BYTES } from '@nessie/schemas'

export type OfficeReadOptions = { maxBytes?: number; maxCharacters?: number; allRows?: boolean }

/** Each local parser has its own process, a bounded source and a hard deadline. */
export const extractOfficeText = (
  bytes: Buffer, filename: string, mime: string, options: OfficeReadOptions = {},
): Promise<string> => {
  if (bytes.length > (options.maxBytes ?? DIRECT_DOCUMENT_READ_MAX_BYTES)) {
    throw new Error('Document exceeds the extraction limit.')
  }
  return new Promise((resolve, reject) => {
    const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
    const child = fork(new URL(`./office-reader.${extension}`, import.meta.url), [], {
      serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      execArgv: [...process.execArgv.filter(arg => !arg.startsWith('--test')), '--max-old-space-size=512'],
    })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error('Document extraction timed out; try a smaller document.'))
    }, 60_000)
    const cleanup = (): void => { clearTimeout(timer); child.kill('SIGKILL') }
    child.once('error', error => { cleanup(); reject(error) })
    child.once('exit', code => {
      clearTimeout(timer)
      reject(new Error(`Document extraction stopped before returning text (exit ${code}).`))
    })
    child.once('message', (message: { text?: unknown; error?: unknown }) => {
      cleanup()
      if (typeof message.text === 'string') resolve(message.text)
      else reject(new Error(typeof message.error === 'string' ? message.error : 'Invalid document extraction result.'))
    })
    child.send({ bytes, filename, mime, options })
  })
}

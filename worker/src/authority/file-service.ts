import { Readable } from 'node:stream'
import { TeamScopeError } from '@nessie/db'
import { withoutTeamAuthority, type FileService } from '@nessie/runtime'

import { captureWorkerExternalOperation } from './claim-context.js'
import { bindServiceToWorkerClaims } from './claim-services.js'
import { bindIteratorToWorkerClaim } from './claim-stream.js'

/** No bytes enter this Readable's buffer: each awaited chunk crosses its original claim boundary. */
class WorkerFileStream extends Readable {
  readonly #source: Readable
  readonly #iterator: AsyncIterableIterator<unknown>

  constructor(source: Readable) {
    super()
    this.#source = source
    // Retain storage errors until the authorized async iterator observes them.
    source.on('error', () => undefined)
    this.#iterator = bindIteratorToWorkerClaim(async () => source[Symbol.asyncIterator](), () => { this.destroy() })
  }

  override [Symbol.asyncIterator](): NodeJS.AsyncIterator<unknown> { return this.#iterator }

  override _read(): void {
    this.destroy(new TeamScopeError('Worker file bytes require awaited original-claim iteration.'))
  }

  override _destroy(error: Error | null, callback: (error: Error | null) => void): void {
    this.#source.destroy(error ?? undefined)
    callback(error)
  }
}

type FileReadResult = Awaited<ReturnType<FileService['openStream'] | FileService['openDownload']>>

/** The same FileService serves tools and jobs; stream lifetimes require an additional chunk boundary. */
export const bindFileServiceToWorkerClaims = (service: FileService): FileService => {
  const bound = bindServiceToWorkerClaims(service, { network: true })
  return new Proxy(bound, {
    get: (target, property) => {
      if (property !== 'openStream' && property !== 'openThumbnailStream' && property !== 'openDownload') {
        return Reflect.get(target, property)
      }
      return async (...args: unknown[]) => {
        const original = captureWorkerExternalOperation()
        const state: { opened: FileReadResult } = { opened: null }
        try {
          const opened = await original(async () => {
            state.opened = await Reflect.apply(service[property], service, args) as FileReadResult
            return state.opened
          })
          if (opened && 'stream' in opened) return { ...opened, stream: new WorkerFileStream(opened.stream) }
          return opened
        } catch (error) {
          // An object may open before fresh output admission refuses it.
          await withoutTeamAuthority(async () => {
            if (state.opened && 'stream' in state.opened) state.opened.stream.destroy()
          })
          throw error
        }
      }
    },
  })
}

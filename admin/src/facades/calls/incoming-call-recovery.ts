import { ApiClientError } from '@nessie/client-core'
import type { CurrentIncomingCalls } from '@nessie/schemas'
import type { EventStreamConnection } from '../realtime/event-stream-fanout'

/** One global calls reader. Attaching it never waits for or blocks live frames. */
export const createIncomingCallRecovery = (input: {
  apply: (calls: CurrentIncomingCalls, startedVersion: number) => void
  isCurrent: () => boolean
  load: (signal: AbortSignal) => Promise<CurrentIncomingCalls>
  retire: () => void
  version: () => number
}) => {
  let current: EventStreamConnection | null = null
  let cancelCurrent: (() => void) | undefined
  let pending: Promise<void> | undefined
  let dirty = false
  let disposed = false
  const refused = new WeakSet<EventStreamConnection>()
  const valid = (connection: EventStreamConnection, controller: AbortController) =>
    !disposed && !controller.signal.aborted && current === connection && input.isCurrent()

  const read = (connection: EventStreamConnection, controller: AbortController): void => {
    if (pending) { dirty = true; return }
    pending = (async () => {
      do {
        dirty = false
        const startedVersion = input.version()
        try {
          const calls = await input.load(controller.signal)
          if (valid(connection, controller)) input.apply(calls, startedVersion)
        } catch (error) {
          if (!valid(connection, controller)) return
          if (error instanceof ApiClientError && [401, 403, 404].includes(error.status)) {
            input.retire()
            refused.add(connection)
            controller.abort()
            if (current === connection) current = null
            return
          }
          // A transient failure retains current calls. A later attach/gap retries.
        }
      } while (dirty && valid(connection, controller))
    })().finally(() => {
      if (current === connection) pending = undefined
    })
  }
  let controller: AbortController | undefined
  const connected = (connection: EventStreamConnection): void => {
    if (disposed || !input.isCurrent() || refused.has(connection)
      || connection.signal?.aborted || current === connection) return
    cancelCurrent?.()
    current = connection
    pending = undefined
    dirty = false
    controller = new AbortController()
    const ownedController = controller
    const retire = () => {
      ownedController.abort()
      if (current === connection) { current = null; pending = undefined; dirty = false }
    }
    connection.signal?.addEventListener('abort', retire, { once: true })
    cancelCurrent = () => { connection.signal?.removeEventListener('abort', retire); retire() }
    read(connection, ownedController)
  }
  return {
    connected,
    recover: (connection: EventStreamConnection): void => {
      if (current !== connection) connected(connection)
      else if (controller && valid(connection, controller)) read(connection, controller)
    },
    isCurrentConnection: (connection: EventStreamConnection): boolean => current === connection
      && !disposed && !connection.signal?.aborted && input.isCurrent(),
    dispose: (): void => { disposed = true; cancelCurrent?.() },
  }
}

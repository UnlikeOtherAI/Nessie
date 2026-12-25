import { KelpiePresentationSchema } from '@nessie/schemas/kelpie-host'
import type { CoreServiceContext } from '../contract'
import { fieldsOf, readData, rowsOf } from '../navigation/read'
import type { ActivityFeed } from './activity'

type Parts = {
  context: CoreServiceContext
  threadId: string
  clientId: string
  feed: Pick<ActivityFeed, 'follow'>
  wait(milliseconds: number): Promise<void>
  /** Opens the browser and answers with its installation, once an assistant may drive it. */
  connect(): Promise<string>
  report(error: unknown): void
}

const PRESENTATIONS = '/api/v1/integrations/kelpie/presentations'
/** The server registers the browser a moment after the app has allowed it. */
const AGAIN_MS = 500

/**
 * While one conversation is open, answers an assistant that asks for the
 * browser of the device its message came from
 * (`admin/src/facades/kelpie/useNativeKelpiePresentation.ts`). Returns what
 * ends it.
 */
export const watchPresentations = (parts: Parts): (() => void) => {
  const { clientId, context, report, threadId, wait } = parts
  const query = `threadId=${encodeURIComponent(threadId)}&clientId=${encodeURIComponent(clientId)}`
  const done = new Set<string>()
  let live = true
  let busy = false
  let again = false

  const answer = async (): Promise<void> => {
    const pending = fieldsOf(await readData(context.request, `${PRESENTATIONS}?${query}`))
    for (const row of rowsOf(pending.requests)) {
      const parsed = KelpiePresentationSchema.safeParse(row)
      if (!parsed.success) continue
      const { clientId: client, expiresAt, id, threadId: thread } = parsed.data
      const expires = Date.parse(expiresAt)
      if (!live || client !== clientId || thread !== threadId || expires <= Date.now() || done.has(id)) continue
      const installationId = await parts.connect().catch((error: unknown) => {
        report(error)
        return null
      })
      const body = installationId ? { clientId, status: 'ready', installationId } : { clientId, status: 'failed' }
      while (live && Date.now() < expires) {
        const result = fieldsOf(await readData(context.request, `${PRESENTATIONS}/${id}?${query}`,
          { method: 'POST', body }))
        if (result.acknowledged === true) {
          done.add(id)
          break
        }
        if (!installationId) break
        await wait(AGAIN_MS)
      }
    }
  }

  const reconcile = (): void => {
    if (busy) {
      again = true
      return
    }
    busy = true
    void (async () => {
      do {
        again = false
        await answer()
      } while (again && live)
    })().catch(report).finally(() => { busy = false })
  }

  const stop = parts.feed.follow(context, {
    joined: reconcile,
    // A read renews an expired bearer before the socket is joined again.
    lost: reconcile,
    event: (name, event) => {
      if (name === 'kelpie.presentation' && event.clientId === clientId && event.threadId === threadId) reconcile()
    },
  })
  reconcile()
  return () => {
    live = false
    stop()
  }
}

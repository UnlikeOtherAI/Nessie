import type { PrismaClient } from '@prisma/client'
import type { MailboxUidRange } from '@nessie/agent-mail'
import { ConnectedMailError, listConnectedMailThreads, type Actor, type ConnectedMailDeps } from './connected-mail.js'

export type CommsMailboxSyncWindow = {
  folder?: string; uidRange?: MailboxUidRange; cursor?: string; automationExcluded?: boolean
}

/** Folder-arrival continuations belong to their queue job. The endpoint's
 * ordinary INBOX history/live cursor cannot be read or overwritten by them. */
export const readCommsMailboxPages = async (
  prisma: PrismaClient,
  actor: Actor,
  input: CommsMailboxSyncWindow & { accountId: string; history: boolean; source?: 'mailbox' | 'gmail' },
  endpoint: { historyCursor: string | null; liveCursor: string | null },
  deps: ConnectedMailDeps & { listThreads?: typeof listConnectedMailThreads },
  assertAuthorized: () => Promise<void>,
) => {
  const list = deps.listThreads ?? listConnectedMailThreads
  if (input.folder && (!input.uidRange || input.history)) throw new Error('COMMS_ENDPOINT_NOT_AVAILABLE')
  const page = await list(prisma, actor, { source: input.source ?? 'mailbox', accountId: input.accountId, pageSize: 25,
    ...(input.folder ? { folder: input.folder, uidRange: input.uidRange, cursor: input.cursor }
      : input.history && endpoint.historyCursor ? { cursor: endpoint.historyCursor } : {}),
  }, deps)
  const pages = [page]
  let liveCursor: string | undefined = input.folder ? page.nextCursor : undefined
  if (!input.history && !input.folder) {
    let continuation = endpoint.liveCursor ?? page.nextCursor
    if (continuation) {
      await assertAuthorized()
      try {
        pages.push(await list(prisma, actor, {
          source: input.source ?? 'mailbox', accountId: input.accountId, pageSize: 25, cursor: continuation,
        }, deps))
      } catch (error) {
        if (!(error instanceof ConnectedMailError) || error.code !== 'STALE_CURSOR') throw error
        continuation = page.nextCursor
        if (continuation) {
          await assertAuthorized()
          pages.push(await list(prisma, actor, {
            source: input.source ?? 'mailbox', accountId: input.accountId, pageSize: 25, cursor: continuation,
          }, deps))
        }
      }
    }
    liveCursor = pages.at(-1)?.nextCursor
  }
  return { page, pages, liveCursor }
}

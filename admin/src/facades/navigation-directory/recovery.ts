import type { QueryClient } from '@tanstack/react-query'
import type { QueryKey } from '@tanstack/react-query'
import { isCurrentTeamContent, readTeamContentContext, type TeamContentContext } from '../../lib/team-content-context'
import { channelKeys } from '../channels/keys'
import { agentKeys } from '../agents/keys'
import { knowledgeKeys } from '../knowledge/keys'

type Retry = { attempts: number; timer?: ReturnType<typeof setTimeout>; operation: () => Promise<unknown> }
type Recovery = { context: TeamContentContext; entries: Map<string, Retry> }
const recoveries = new WeakMap<QueryClient, Recovery>()

const transient = (error: unknown): boolean => {
  if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number') {
    return error.status === 408 || error.status === 429 || error.status >= 500
  }
  return !(error instanceof DOMException && error.name === 'AbortError')
}

const recoveryFor = (client: QueryClient): Recovery => {
  const context = readTeamContentContext()
  const existing = recoveries.get(client)
  if (existing?.context === context) return existing
  const recovery = { context, entries: new Map<string, Retry>() }
  const retire = () => {
    for (const entry of recovery.entries.values()) clearTimeout(entry.timer)
    recovery.entries.clear()
    if (recoveries.get(client) === recovery) recoveries.delete(client)
  }
  context.signal.addEventListener('abort', retire, { once: true })
  recoveries.set(client, recovery)
  return recovery
}

export const finishDirectoryRecovery = (client: QueryClient, key: string): void => {
  const recovery = recoveries.get(client)
  clearTimeout(recovery?.entries.get(key)?.timer)
  recovery?.entries.delete(key)
}

/** Retry the supported reader, so incoming events and retry work share its coalescer. */
export const scheduleDirectoryRecovery = (
  client: QueryClient, key: string, operation: () => Promise<unknown>, error: unknown,
): void => {
  if (!transient(error)) { finishDirectoryRecovery(client, key); return }
  const recovery = recoveryFor(client)
  if (!recovery.context.key || !isCurrentTeamContent(recovery.context)) return
  const previous = recovery.entries.get(key)
  clearTimeout(previous?.timer)
  const entry: Retry = { attempts: (previous?.attempts ?? 0) + 1, operation }
  entry.timer = setTimeout(() => {
    if (!isCurrentTeamContent(recovery.context) || recovery.entries.get(key) !== entry) return
    entry.timer = undefined
    void entry.operation().catch(() => undefined)
  }, Math.min(30_000, 1_000 * 2 ** Math.min(entry.attempts - 1, 5)))
  recovery.entries.set(key, entry)
}

const knowledgeFamilies: ReadonlySet<unknown> = new Set([
  knowledgeKeys.root[0], knowledgeKeys.spaces[0], knowledgeKeys.pagesAll[0], knowledgeKeys.pageAll[0],
  knowledgeKeys.latestAll[0], knowledgeKeys.sharedWithMe[0], knowledgeKeys.recentPagesAll[0],
  knowledgeKeys.myDocs[0], knowledgeKeys.versions()[0],
])
const directoryRead = (key: QueryKey): boolean => key[0] === channelKeys.all[0]
  || (key[0] === agentKeys.all[0] && key[2] === 'conversations') || knowledgeFamilies.has(key[0])

/** A gap has no row IDs to replay: reconcile only mounted Channels/Documents reads. */
export const reconcileChannelDocuments = async (client: QueryClient): Promise<void> => {
  const context = readTeamContentContext()
  if (!context.key || !isCurrentTeamContent(context)) return
  await client.invalidateQueries({ predicate: query => directoryRead(query.queryKey), refetchType: 'none' })
  if (!isCurrentTeamContent(context)) return
  await Promise.all(client.getQueryCache().getAll().filter(query => query.isActive() && directoryRead(query.queryKey))
    .map(async query => {
      const key = `read:${query.queryHash}`
      const refresh = async (): Promise<void> => {
        if (!isCurrentTeamContent(context)) return
        try {
          await client.refetchQueries({ queryKey: query.queryKey, exact: true },
            { cancelRefetch: false, throwOnError: true })
          finishDirectoryRecovery(client, key)
        } catch (error) {
          if (isCurrentTeamContent(context)) scheduleDirectoryRecovery(client, key, refresh, error)
        }
      }
      await refresh()
    }))
}

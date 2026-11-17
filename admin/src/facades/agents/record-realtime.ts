import type { QueryClient } from '@tanstack/react-query'
import { AgentRecordSchema } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import type { ApiClient } from '../../lib/api-client'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { cacheAgentRecord } from './record-cache'
import { agentKeys } from './keys'
import { settleDirectoryReads } from '../realtime/settle-reads'
import { taskIdentityReadFilters } from '../tasks/identity-reference-cache'

// The shell and an open conversation share a socket and QueryClient. One
// in-flight read per id coalesces their handlers; a later event schedules one
// more authoritative read, so an edit during the first read cannot be lost.
const pending = new WeakMap<QueryClient, Map<string, { event: object; dirty: boolean; promise: Promise<void> }>>()

export const refreshAgentRecord = (
  client: QueryClient, api: ApiClient, agentId: string, event: object,
): Promise<void> => {
  const content = readTeamContentContext()
  if (!content.key) return Promise.resolve()
  let reads = pending.get(client)
  if (!reads) { reads = new Map(); pending.set(client, reads) }
  const key = `${content.generation}:${agentId}`
  const current = reads.get(key)
  if (current) {
    if (current.event !== event) { current.event = event; current.dirty = true }
    return current.promise
  }
  const entry = { event, dirty: false, promise: Promise.resolve() }
  entry.promise = (async () => {
    do {
      entry.dirty = false
      try {
        await settleDirectoryReads(client, [
          ...taskIdentityReadFilters,
          { queryKey: agentKeys.all, exact: true }, { queryKey: agentKeys.allScopes, exact: true },
          { queryKey: agentKeys.detail(agentId, content.generation), exact: true },
        ])
        if (!isCurrentTeamContent(content)) return
        const agent = await api.get(`/api/agents/${encodeURIComponent(agentId)}`, AgentRecordSchema)
        if (!isCurrentTeamContent(content)) return
        cacheAgentRecord(client, agentId, agent)
        void client.invalidateQueries({ queryKey: agentKeys.publishStanding(agentId, content.generation), exact: true },
          { cancelRefetch: false })
      } catch (error) {
        if (!isCurrentTeamContent(content)) return
        if (error instanceof ApiClientError && [403, 404].includes(error.status)) {
          cacheAgentRecord(client, agentId, null)
        } else {
          throw error
        }
      }
    } while (entry.dirty && isCurrentTeamContent(content))
  })().finally(() => { reads.delete(key) })
  reads.set(key, entry)
  return entry.promise
}

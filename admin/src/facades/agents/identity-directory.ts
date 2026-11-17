import { useShellQuerySubscription, useShellReadPolicy } from '../realtime/shell-read-policy'
import { ApiClientError } from '@nessie/client-core'
import { useMemo } from 'react'
import { useEventStream } from '../realtime/event-stream'
import { createCoalescedQueryRefresh } from '../realtime/coalesced-refresh'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AgentIdentityRecordSchema, type AgentIdentityRecord } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from './keys'

/** Name/picture readers must never mount the full agent catalogue. */
export const useAgentIdentities = (enabled = true) => {
  const policy = useShellReadPolicy()
  const api = useApiClient()
  return useQuery<AgentIdentityRecord[]>({
    ...useShellQuerySubscription(agentKeys.identities),
    queryKey: agentKeys.identities,
    queryFn: async () => {
      try { return await api.get('/api/agents/identities', AgentIdentityRecordSchema.array()) }
      catch (error) {
        if (!(error instanceof ApiClientError) || error.status !== 404) throw error
        // Older servers in the deployment overlap still own the full catalogue.
        return api.get('/api/agents?scope=all', AgentIdentityRecordSchema.array())
      }
    },
    enabled: enabled && policy.directoryEnabled,
  })
}


/** Mounted once by the identity provider, not once per menu observer. */
export const useAgentIdentityEvents = (): void => {
  const client = useQueryClient()
  const refresh = useMemo(() => createCoalescedQueryRefresh(client, { queryKey: agentKeys.identities }), [client])
  useEventStream({ enabled: true, onFrame: frame => {
    if (frame.event === 'agent.created' || frame.event === 'agent.spawned' || frame.event === 'agent.updated'
      || frame.event === 'agent.deleted' || frame.event === 'directory.updated') refresh()
  } })
}

/** Name/avatar selectors retain the catalogue's visible versus system-inclusive choice. */
export const useAgentDisplayDirectory = ({ enabled = true, scope = 'visible' }: {
  enabled?: boolean; scope?: 'visible' | 'all'
} = {}) => {
  const query = useAgentIdentities(enabled)
  const data = useMemo(() => scope === 'all' ? query.data : query.data?.filter(agent =>
    !agent.systemManaged && agent.agentKind !== 'personal_assistant'),
    [query.data, scope])
  return { ...query, data }
}

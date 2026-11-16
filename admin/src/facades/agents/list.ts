import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AgentListRowSchema, type AgentListRow } from '@nessie/schemas'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { usePagedList } from '../pagination/usePagedList'
import { agentKeys } from './keys'

/** The Agents home reads its rows, owner pictures and availability together. */
export const useAgentList = (search = '', enabled = true) => {
  const client = useQueryClient()
  const content = useTeamContentContext()
  const list = usePagedList<AgentListRow>({
    enabled: enabled && content.key !== null, refetchInterval: 60_000,
    preferenceKey: 'agents', path: '/api/agents',
    queryKey: agentKeys.list(content.generation), schema: AgentListRowSchema.array(),
    params: { scope: 'all', listTab: 'all', q: search || undefined, projection: 'list-row' },
  })
  useEffect(() => {
    if (content.key === null || !list.query.data) return
    for (const row of list.query.data.data) {
      if (row.availability) client.setQueryData(agentKeys.availability(row.id, content.generation), row.availability)
    }
  }, [client, content.key, content.generation, list.query.data])
  return list
}

import type { QueryClient } from '@tanstack/react-query'
import { AgentPageSchema, AgentPageLiveSchema, type AgentPage } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { seedCompositeData, seedCompositeMember } from '../composite-cache'
import { agentMailboxKeys } from '../agent-mailbox/keys'
import { agentStoreKeys } from '../agent-store/keys'
import { agentKeys } from './keys'

export const seedAgentPage = (cache: QueryClient, answer: AgentPage, generation: string | null): void => {
  const id = answer.record.id
  seedCompositeData(cache, agentKeys.detail(id, generation), answer.record)
  seedCompositeMember(cache, agentKeys.documents(id), answer, 'documents')
  seedCompositeMember(cache, agentKeys.attention(id), answer, 'attention')
  seedCompositeMember(cache, agentKeys.status(id), answer, 'status')
  seedCompositeMember(cache, agentKeys.availability(id, generation), answer, 'availability')
  seedCompositeMember(cache, agentMailboxKeys.mailbox(id), answer, 'mailbox')
  seedCompositeMember(cache, agentStoreKeys.publication(id), answer, 'publication')
  seedCompositeMember(cache, agentKeys.funding(id, answer.record.teamId ?? undefined, generation), answer, 'funding')
  cache.setQueryData(agentKeys.live(id, generation), {
    status: answer.status, availability: answer.availability, refusals: answer.refusals,
  })
}

export const fetchAgentPage = async (api: ApiClient, cache: QueryClient, agentId: string,
  generation: string | null) => {
  const answer = await api.get(`/api/agents/${encodeURIComponent(agentId)}/page`, AgentPageSchema)
  seedAgentPage(cache, answer, generation)
  return true
}

export const fetchAgentPageLive = async (api: ApiClient, cache: QueryClient, agentId: string,
  generation: string | null) => {
  const answer = await api.get(`/api/agents/${encodeURIComponent(agentId)}/page/live`, AgentPageLiveSchema)
  seedCompositeMember(cache, agentKeys.status(agentId), answer, 'status')
  seedCompositeMember(cache, agentKeys.availability(agentId, generation), answer, 'availability')
  return answer
}

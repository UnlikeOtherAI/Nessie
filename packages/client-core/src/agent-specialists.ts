import {
  AgentSpecialistCandidatesSchema, AgentSpecialistGraphSchema, SubAgentTemplateAddedSchema, SubAgentTemplatesSchema,
  type AddSubAgentTemplateBody, type AgentSpecialistGraph, type SubAgentTemplateKey, type UpsertAgentSpecialistBody,
} from '@nessie/schemas'
import type { ApiClient } from './api-client.js'

/** The page and saved chat presentation use the same validated graph read. */
export const createAgentSpecialistsApi = (client: ApiClient) => ({
  graph: (agentId: string, options: { revision?: string; rootRunId?: string } = {}) => {
    const query = new URLSearchParams(options).toString()
    return client.get(`/api/v1/agents/${encodeURIComponent(agentId)}/specialists${query ? `?${query}` : ''}`, AgentSpecialistGraphSchema)
  },
  candidates: (agentId: string) => client.get(
    `/api/v1/agents/${encodeURIComponent(agentId)}/specialists/candidates`, AgentSpecialistCandidatesSchema,
  ),
  /** The ready-made sub-agents this agent can be given. */
  templates: (agentId: string) => client.get(
    `/api/v1/agents/${encodeURIComponent(agentId)}/specialists/templates`, SubAgentTemplatesSchema,
  ),
  /** Makes a ready-made sub-agent and connects it to this agent. */
  addTemplate: (agentId: string, key: SubAgentTemplateKey, body: AddSubAgentTemplateBody = {}) => client.post(
    `/api/v1/agents/${encodeURIComponent(agentId)}/specialists/templates/${encodeURIComponent(key)}`,
    body, undefined, SubAgentTemplateAddedSchema,
  ),
  upsert: (agentId: string, specialistId: string, body: UpsertAgentSpecialistBody) => client.put(
    `/api/v1/agents/${encodeURIComponent(agentId)}/specialists/${encodeURIComponent(specialistId)}`,
    body, undefined, AgentSpecialistGraphSchema,
  ),
  remove: async (agentId: string, specialistId: string): Promise<AgentSpecialistGraph> =>
    AgentSpecialistGraphSchema.parse(
      await client.delete(`/api/v1/agents/${encodeURIComponent(agentId)}/specialists/${encodeURIComponent(specialistId)}`),
    ),
})

import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  AgentModelSelectionError,
  AgentSpecialistError,
  exportAgentPackage,
  LedgerAgentModelCatalogError,
  SpecialistAuthorityUnavailableError,
  type ExportedAgentPackage,
  type SubAgentTemplateDeps,
} from '@nessie/team-admin'

import { createAgentStoreDeps } from '../routes/agent-store.js'
import type { createKnowledgeAccess } from '../routes/knowledge-base-access.js'
import type { RouteDeps } from '../routes/types.js'
import { updateAgentForPerson, type UpdateAgentBody } from '../services/agent-configuration.js'
import { readAgentCoreForPerson } from '../services/agent-core-read.js'
import { agentModelTierSourcesFor } from '../services/agent-model-tier-sources.js'
import { createAgentForPerson, type CreateAgentBody } from '../services/agent-creation.js'
import { AgentEditAuthorityError } from '../services/agent-management.js'
import { AgentToolPolicyError } from '../services/agent-tool-policy.js'
import { AgentManagementError } from '../services/agents.js'
import { LocalInferenceBindingError } from '../services/local-inference-bindings.js'

/**
 * What the agent tools are built with: the functions the agent routes call,
 * closed over the process's own dependencies by the composition root. A tool
 * never creates or changes an agent by a second path
 * (docs/standards/paired-agents.md → "Agents").
 */
export type McpAgentsRuntime = {
  /** `POST /api/agents`'s function. */
  create: (actor: AuthorizedActionContext, body: CreateAgentBody) => ReturnType<typeof createAgentForPerson>
  /** `PUT /api/agents/:agentId`'s function; null when the person cannot see such an agent. */
  update: (actor: AuthorizedActionContext, agentId: string, body: UpdateAgentBody) =>
    ReturnType<typeof updateAgentForPerson>
  /** The agent's instructions and personality as this person may read them. */
  core: (actor: AuthorizedActionContext, agentId: string) => ReturnType<typeof readAgentCoreForPerson>
  /** What adding a ready-made sub-agent needs, as the Sub-agents tab's route builds it. */
  subAgentDeps: (actor: AuthorizedActionContext) => SubAgentTemplateDeps
  /** `GET /api/agents/:agentId/package`'s function: the agent and its sub-agents as a package. */
  exportPackage: (actor: AuthorizedActionContext, agentId: string) => Promise<ExportedAgentPackage>
}

export const createMcpAgentsRuntime = (
  deps: RouteDeps,
  coreKnowledge: ReturnType<typeof createKnowledgeAccess>,
): McpAgentsRuntime => ({
  core: (actor, agentId) => readAgentCoreForPerson(deps, coreKnowledge, actor, agentId),
  exportPackage: (actor, agentId) => exportAgentPackage(deps.prisma, createAgentStoreDeps(deps), actor, agentId),
  create: (actor, body) => createAgentForPerson(deps, coreKnowledge, actor, body,
    (error) => console.warn('[mcp] agent avatar generation failed; creating the agent without one', error)),
  subAgentDeps: (actor) => ({
    avatarGeneration: {
      config: deps.config.model,
      ledgerIdentity: deps.ledgerIdentity,
      onFailure: (error) => console.warn('[mcp] sub-agent avatar generation failed', error),
    },
    files: deps.fileService,
    knowledge: coreKnowledge.provider,
    models: agentModelTierSourcesFor(deps, actor),
  }),
  update: (actor, agentId, body) => updateAgentForPerson(deps, coreKnowledge, actor, agentId, body),
})

export const AGENTS_UNAVAILABLE = {
  code: 'AGENTS_UNAVAILABLE',
  error: 'Agents cannot be managed on this deployment right now.',
} as const

/**
 * A named refusal of the agent services, as a result a program can read and
 * act on. Anything else is a fault and is thrown.
 */
const agentRefusal = (error: unknown): { code: string; error: string } => {
  if (error instanceof AgentSpecialistError || error instanceof SpecialistAuthorityUnavailableError
    || error instanceof AgentManagementError || error instanceof AgentModelSelectionError
    || error instanceof AgentEditAuthorityError || error instanceof AgentToolPolicyError
    || error instanceof LedgerAgentModelCatalogError || error instanceof LocalInferenceBindingError) {
    return { code: error.code, error: error.message }
  }
  throw error
}

/** Run an agent call, answering a named refusal as a result. */
export const agentsCall = async <T>(work: () => Promise<T>): Promise<T | { code: string; error: string }> => {
  try {
    return await work()
  } catch (error) {
    return agentRefusal(error)
  }
}

import { ExecutorError } from '@nessie/executor-manage'
import { AgentCoreConflictError, pendingCoreFiles, PlatformSkillError } from '@nessie/knowledge'
import { RememberRequestError } from '@nessie/memory'
import { CatalogContentReviewError } from '@nessie/runtime'
import { AgentCoreReconcileError, reconcileAgentCoreForPerson } from '../services/agent-core-reconcile.js'
import type { AuthorizedActionContext, ReconcileAgentCoreDocumentBody } from '@nessie/schemas'
import {
  AgentModelSelectionError,
  AgentSpecialistError,
  exportAgentPackage,
  LedgerAgentModelCatalogError,
  SpecialistAuthorityUnavailableError,
  type ExportedAgentPackage,
  type SubAgentTemplateDeps,
} from '@nessie/team-admin'
import type { FastifyBaseLogger } from 'fastify'

import { createAgentStoreDeps } from '../routes/agent-store.js'
import { applyExecutorAgentAccessChange } from '../routes/executor-agent-access-change.js'
import type { KnowledgeAccess } from '../services/knowledge-reader.js'
import type { RouteDeps } from '../routes/types.js'
import { AgentChannelBindingError } from '../services/agent-channel-bindings.js'
import { updateAgentForPerson, type UpdateAgentBody } from '../services/agent-configuration.js'
import { readAgentCoreForPerson } from '../services/agent-core-read.js'
import { agentModelTierSourcesFor } from '../services/agent-model-tier-sources.js'
import { createAgentForPerson, type CreateAgentBody } from '../services/agent-creation.js'
import { AgentEditAuthorityError } from '../services/agent-management.js'
import { AgentMemoryError, type AgentMemoriesDeps } from '../services/agent-memories.js'
import { AgentToolGrantError, setAgentExplicitToolGrantsAsPerson } from '../services/agent-tool-grants.js'
import { AgentToolPolicyError } from '../services/agent-tool-policy.js'
import { AgentTriggerWriteError, type AgentTriggerWriteDeps } from '../services/agent-trigger-writes.js'
import { AgentManagementError } from '../services/agents.js'
import { LocalInferenceBindingError } from '../services/local-inference-bindings.js'

/**
 * What the agent tools are built with: the functions the agent routes call,
 * closed over the process's own dependencies by the composition root. A tool
 * never creates or changes an agent by a second path
 * (docs/standards/paired-agents.md → "Agents").
 */
export type McpAgentsRuntime = {
  /** `POST /api/v1/agents`'s function. */
  create: (actor: AuthorizedActionContext, body: CreateAgentBody) => ReturnType<typeof createAgentForPerson>
  /** `PUT /api/v1/agents/:agentId`'s function; null when the person cannot see such an agent. */
  update: (actor: AuthorizedActionContext, agentId: string, body: UpdateAgentBody) =>
    ReturnType<typeof updateAgentForPerson>
  reconcile: (actor: AuthorizedActionContext, agentId: string, body: ReconcileAgentCoreDocumentBody) =>
    ReturnType<typeof reconcileAgentCoreForPerson>
  pending: (actor: AuthorizedActionContext, agentId: string) => ReturnType<typeof pendingCoreFiles>
  /** The agent's instructions and personality as this person may read them. */
  core: (actor: AuthorizedActionContext, agentId: string) => ReturnType<typeof readAgentCoreForPerson>
  /** What adding a ready-made sub-agent needs, as the Sub-agents tab's route builds it. */
  subAgentDeps: (actor: AuthorizedActionContext) => SubAgentTemplateDeps
  /** `GET /api/v1/agents/:agentId/package`'s function: the agent and its sub-agents as a package. */
  exportPackage: (actor: AuthorizedActionContext, agentId: string) => Promise<ExportedAgentPackage>
  /** `PATCH /api/v1/integrations/mcp/tools/policy-targets/:agentId`'s function: explicit grants, all or nothing. */
  setToolGrants: (actor: AuthorizedActionContext, agentId: string,
    entries: ReadonlyArray<{ toolRegistryEntryId: string; enabled: boolean }>) =>
    ReturnType<typeof setAgentExplicitToolGrantsAsPerson>
  /** `PUT /api/v1/identity/accounts/computer:<id>/agents/<agentId>`'s sequence: assign a computer or take it away. */
  setComputerAccess: (actor: AuthorizedActionContext,
    input: { agentId: string; executorId: string; state: 'allowed' | 'denied' }) => Promise<void>
  /** What the trigger routes read and write with. */
  triggers: AgentTriggerWriteDeps
  /** The memory service connection the Memories routes use; null where none is configured. */
  memories: AgentMemoriesDeps | null
}

export const createMcpAgentsRuntime = (
  deps: RouteDeps,
  coreKnowledge: KnowledgeAccess,
  extras: { log?: FastifyBaseLogger; memories?: AgentMemoriesDeps | null } = {},
): McpAgentsRuntime => ({
  reconcile: (actor, agentId, body) => reconcileAgentCoreForPerson(deps, coreKnowledge, actor, agentId, body),
  pending: async (actor, agentId) => pendingCoreFiles(deps.prisma, actor.tenant.organizationId, agentId,
    await coreKnowledge.buildViewer(actor)),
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
  setToolGrants: (actor, agentId, entries) => setAgentExplicitToolGrantsAsPerson(deps, actor, agentId, entries),
  setComputerAccess: async (actor, input) => {
    if (!extras.log) throw new Error('Computer access changes need the process logger')
    await applyExecutorAgentAccessChange(deps, extras.log, actor, input)
  },
  triggers: deps,
  memories: extras.memories ?? null,
})

export const AGENTS_UNAVAILABLE = {
  code: 'AGENTS_UNAVAILABLE',
  error: 'Agents cannot be managed on this deployment right now.',
} as const

type Refusal = { code: string; error: string; details?: unknown }

/**
 * A named refusal of the agent services, as a result a program can read and
 * act on. Anything else is a fault and is thrown.
 */
const agentRefusal = (error: unknown): Refusal => {
  if (error instanceof AgentCoreConflictError || error instanceof AgentCoreReconcileError) {
    return { code: error.code, error: error.message + (error.code === 'AGENT_CORE_DRAFT_PENDING'
      ? ' Read pendingDrafts with nessie_agent_get. Ask the person which version to use before calling nessie_agent_core_reconcile.'
      : '') }
  }
  if (error instanceof AgentSpecialistError || error instanceof SpecialistAuthorityUnavailableError
    || error instanceof AgentManagementError || error instanceof AgentModelSelectionError
    || error instanceof AgentEditAuthorityError || error instanceof LedgerAgentModelCatalogError
    || error instanceof LocalInferenceBindingError || error instanceof ExecutorError
    || error instanceof AgentChannelBindingError || error instanceof AgentMemoryError) {
    return { code: error.code, error: error.message }
  }
  if (error instanceof AgentToolPolicyError || error instanceof AgentToolGrantError
    || error instanceof AgentTriggerWriteError) {
    return { code: error.code, error: error.message, ...(error.details ? { details: error.details } : {}) }
  }
  if (error instanceof PlatformSkillError || error instanceof CatalogContentReviewError) {
    return { code: 'AGENT_SKILL_ERROR', error: error.message }
  }
  if (error instanceof RememberRequestError) {
    return { code: `MEMORY_${error.failure.toUpperCase()}`,
      error: 'The memory service could not answer this request. Try again shortly.' }
  }
  throw error
}

/** Run an agent call, answering a named refusal as a result. */
export const agentsCall = async <T>(work: () => Promise<T>): Promise<T | Refusal> => {
  try {
    return await work()
  } catch (error) {
    return agentRefusal(error)
  }
}

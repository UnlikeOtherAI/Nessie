import { AgentCoreConflictError, pendingCoreFiles, writeCanonicalAgentCore } from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import {
  assertAgentFieldAuthority,
  assertAgentModelSelection,
  isOrganisationModelLane,
  ledgerAgentModelCatalogRequestHeaders,
} from '@nessie/team-admin'
import type { z } from 'zod'

import type { UpdateAgentBodySchema } from '../contracts/agents.js'
import type { KnowledgeAccess } from './knowledge-reader.js'
import type { RouteDeps } from '../routes/types.js'
import { migrateLegacyAgentCoreDocuments } from './agent-core-documents.js'
import { updateAgentRecord } from './agents.js'
import { emitAuditEvent } from './audit.js'

/*
 * Changing an agent as the person asking: the one function behind
 * `PUT /api/v1/agents/:agentId` and the MCP `nessie_agent_update` tool
 * (docs/standards/paired-agents.md). Null means the person cannot see such an
 * agent. Refusals are thrown as the typed errors the checks raise; each caller
 * maps them to its own answer.
 */

export type AgentConfigurationDeps = Pick<RouteDeps,
  'config' | 'fileService' | 'humanAuthority' | 'isAgentAccessibleToActor' | 'ledgerIdentity' | 'prisma'
  | 'subscriptionSecrets'>

export type UpdateAgentBody = z.infer<typeof UpdateAgentBodySchema> & {
  /**
   * Ordinary tools to set while keeping every other one, merged under the
   * policy lock (`updateAgentRecord`). Not in the REST body: the Access tab
   * sends the whole policy; the MCP `nessie_agent_access_set` tool sends this.
   */
  toolPolicyChanges?: Record<string, boolean>
}

export const updateAgentForPerson = async (
  deps: AgentConfigurationDeps,
  coreKnowledge: Pick<KnowledgeAccess, 'buildViewer' | 'provider'>,
  actorContext: AuthorizedActionContext,
  agentId: string,
  body: UpdateAgentBody,
) => {
  const { prisma } = deps
  const existingAgent = await prisma.agent.findFirst({
    where: {
      id: agentId,
      organizationId: actorContext.tenant.organizationId,
    },
    select: {
      id: true,
      model: true,
      modelSubscriptionId: true,
      modelTier: true,
      thinking: true,
      localInferenceBindingId: true,
      organizationId: true,
      ownerUserId: true,
      projectId: true,
      provider: true,
      systemManaged: true,
      teamId: true,
      todosEnabled: true,
      visibility: true,
    },
  })
  if (!existingAgent || !(await deps.isAgentAccessibleToActor(actorContext, agentId))) return null

  // Who may rewrite this agent is decided by the agent's ownership state and
  // the actor's LIVE membership row — not by the organization owner role this
  // route used to demand, which locked every ordinary member out of even the
  // private agent they own themselves.
  //
  // Asked here as well as inside the service so an unauthorized editor is
  // refused BEFORE the billed Ledger model-catalogue call, exactly as creation
  // validates before spending on avatar generation. The service's own check,
  // taken under the policy lock against the row it writes, remains the
  // authoritative one.
  await assertAgentFieldAuthority(
    prisma,
    {
      organizationId: actorContext.tenant.organizationId,
      sourceActor: actorContext, assuranceResolver: deps.humanAuthority?.assuranceResolver,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    },
    existingAgent,
    {
      ...(body.ownerUserId === undefined ? {} : { ownerUserId: body.ownerUserId }),
      ...(body.todosEnabled === undefined ? {} : { todosEnabled: body.todosEnabled }),
    },
  )

  let canonicalCore: Awaited<ReturnType<typeof writeCanonicalAgentCore>> | null = null
  // Validated as the RESULTING choice, not the patch, and against the
  // agent's owner-to-be rather than the editor: a subscription is the
  // owner's to spend. A tier alone moves the agent onto the organisation's
  // models; `modelSubscriptionId` is returned explicitly so the pointer and
  // the lane can never disagree.
  let modelSubscriptionId: string | null | undefined
  if (body.model !== undefined || body.provider !== undefined || body.modelSubscriptionId !== undefined
    || body.modelTier !== undefined || body.thinking !== undefined) {
    const namesPair = body.provider !== undefined || body.model !== undefined
    const toTier = body.modelTier !== undefined && !namesPair
    const nextProvider = toTier ? null : body.provider ?? existingAgent.provider
    const selection = await assertAgentModelSelection(prisma, {
      agentId: existingAgent.id,
      localInferenceBindingId: body.localInferenceBindingId ?? existingAgent.localInferenceBindingId,
      subscriptionSecrets: deps.subscriptionSecrets,
      actingUserId: actorContext.actor.actorId,
      actingUserIsOrganizationAdmin: isAdminActor(actorContext),
      sourceActor: actorContext,
      config: deps.config.model,
      ...(process.env.LEDGER_PUBLIC_URL
        ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
        : {}),
      model: toTier ? null : body.model ?? existingAgent.model,
      modelTier: body.modelTier,
      // The stored pointer is only meaningful for the stored PROVIDER.
      // Carrying it across a provider change sent a GLM subscription id
      // in to be validated against the person's Kimi links, where it is
      // correctly not found — so switching an agent between two personal
      // plans failed instead of moving it.
      modelSubscriptionId:
        body.modelSubscriptionId
        ?? (nextProvider === existingAgent.provider
          ? existingAgent.modelSubscriptionId ?? undefined
          : undefined),
      organizationId: actorContext.tenant.organizationId,
      ownerUserId:
        body.ownerUserId === undefined
          ? existingAgent.ownerUserId
          : body.ownerUserId,
      // An unchanged tier always passes: the plan moving under an agent
      // must not block renaming it.
      previousThinking: existingAgent.thinking,
      previousTier: isOrganisationModelLane(existingAgent) ? existingAgent.modelTier : null,
      provider: nextProvider,
      requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
        actorContext,
        ledgerIdentity: deps.ledgerIdentity,
      }),
      teamId: existingAgent.teamId,
      thinking: body.thinking,
    })
    modelSubscriptionId = selection.modelSubscriptionId
  }
  // A migrated agent has no writable prompt columns. The exact field
  // authority above (and again in the core service) protects this human
  // action before FileService stages its new canonical Markdown bytes.
  if (body.systemPrompt !== undefined || body.speakingStyle !== undefined || body.instructionsVersion) {
    const viewer = await coreKnowledge.buildViewer(actorContext)
    const marker = await prisma.agentCoreDocumentMigration.findUnique({
      where: { agentId }, select: { id: true },
    })
    if (!marker) {
      await migrateLegacyAgentCoreDocuments(
        prisma,
        coreKnowledge.provider,
        deps.fileService,
        {
          agentId,
          attribution: attributionFromActorContext(actorContext),
          organizationId: actorContext.tenant.organizationId,
          userId: actorContext.actor.actorId,
        },
      )
    }
    canonicalCore = await writeCanonicalAgentCore(
      prisma,
      coreKnowledge.provider,
      deps.fileService,
      {
        actor: {
          organizationId: actorContext.tenant.organizationId,
          sourceActor: actorContext, assuranceResolver: deps.humanAuthority?.assuranceResolver,
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          userId: actorContext.actor.actorId,
        },
        agentId,
        attribution: attributionFromActorContext(actorContext),
        organizationId: actorContext.tenant.organizationId,
        ...(body.speakingStyle === undefined ? {} : { speakingStyle: body.speakingStyle }),
        ...(body.systemPrompt === undefined ? {} : { systemPrompt: body.systemPrompt }),
        userId: actorContext.actor.actorId,
        // The agent page saves each field as it is committed, so every
        // instruction edit here is an autosave (version-collapse.ts).
        versionIntent: body.instructionsVersion ? 'version' : 'autosave',
      },
    ).catch(async (error: unknown) => {
      if (!(error instanceof AgentCoreConflictError) || error.code !== 'AGENT_CORE_DRAFT_PENDING') throw error
      const files = await pendingCoreFiles(prisma, actorContext.tenant.organizationId, agentId, viewer)
      const file = files.find(file => file.role === 'identity' ? body.systemPrompt !== undefined
        : body.speakingStyle !== undefined)
      throw new AgentCoreConflictError(error.code, file)
    })
  }
  const recordPatch = { ...body }
  delete recordPatch.speakingStyle
  delete recordPatch.systemPrompt
  delete recordPatch.instructionsVersion
  const agent = await updateAgentRecord(
    prisma,
    agentId,
    {
      organizationId: actorContext.tenant.organizationId,
      sourceActor: actorContext, assuranceResolver: deps.humanAuthority?.assuranceResolver,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    },
    {
      ...recordPatch,
      ...(modelSubscriptionId === undefined ? {} : { modelSubscriptionId }),
      organizationId: actorContext.tenant.organizationId,
    },
    deps.config, { humanAuthority: deps.humanAuthority },
  )
  if (!agent) return null

  // A transfer changes who can see this agent at all, so it is recorded in
  // the tamper-evident chain (a column overwrite keeps no history of its own)
  // and broadcast, so a newly-owned agent appears without a manual refresh.
  const nextOwnerUserId = agent.ownerUserId ?? null
  if (body.ownerUserId !== undefined && nextOwnerUserId !== existingAgent.ownerUserId) {
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'agent.owner_changed',
      metadata: {
        nextOwnerUserId,
        previousOwnerUserId: existingAgent.ownerUserId,
      },
      outcome: 'success',
      resourceId: agentId,
      resourceType: 'agent',
    })
  }

  return {
    ...agent,
    ...(canonicalCore ? {
      speakingStyle: canonicalCore.speakingStyle || null,
      systemPrompt: canonicalCore.systemPrompt,
    } : {}),
  }
}

import { agentRealtimeScopes } from '@nessie/db'
import type { KnowledgeProvider } from '@nessie/knowledge'
import type { FastifyInstance } from 'fastify'
import { AgentRecordSchema, UpdateAgentBodySchema } from '../contracts/agents.js'
import { parseAgentId } from '@nessie/schemas'
import { writeCanonicalAgentCore } from '@nessie/knowledge'
import {
  attributionFromActorContext,
  resolveLiveEntitlementDecision,
  UoaEntitlementAuthorizationError,
} from '@nessie/runtime'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { updateAgentRecord } from '../services/agents.js'
import {
  assertAgentFieldAuthority,
  assertAgentModelSelection,
  ledgerAgentModelCatalogRequestHeaders,
  type UoaRosterDeps,
} from '@nessie/team-admin'
import {
  sendAgentOwnerAuthorityError,
  sendAgentEditAuthorityError,
  sendAgentManagementError,
  sendAgentModelCatalogError,
  sendAgentModelSelectionError,
  sendProtectedPolicyError,
} from './agent-route-errors.js'
import type { RouteDeps } from './types.js'
import { migrateLegacyAgentCoreDocuments } from '../services/agent-core-documents.js'
import type { createKnowledgeAccess } from './knowledge-base-access.js'

export type AgentConfigurationRouteDeps = Pick<RouteDeps,
  | 'config'
  | 'fileService'
  | 'isAgentAccessibleToActor'
  | 'ledgerIdentity'
  | 'prisma'
  | 'requireActorContext'
  | 'subscriptionSecrets'
> & { realtimeHub: Pick<RouteDeps['realtimeHub'], 'publishWs'> }

type AgentConfigurationKnowledgeAccess = Pick<ReturnType<typeof createKnowledgeAccess>, 'buildViewer'> & {
  provider: KnowledgeProvider
}

export const registerAgentConfigurationRoutes = (
  app: FastifyInstance, deps: AgentConfigurationRouteDeps, coreKnowledge: AgentConfigurationKnowledgeAccess,
  ownerRosterDeps: UoaRosterDeps = {},
): void => {
  const { prisma, realtimeHub, requireActorContext, isAgentAccessibleToActor } = deps

  app.put('/api/agents/:agentId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(UpdateAgentBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const { agentId } = request.params as { agentId: string }
    const existingAgent = await prisma.agent.findFirst({
      where: {
        id: agentId,
        organizationId: actorContext.tenant.organizationId,
      },
      select: {
        id: true,
        model: true,
        modelSubscriptionId: true,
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
    if (
      !existingAgent
      || !(await isAgentAccessibleToActor(actorContext, agentId))
    ) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }
    // Who may rewrite this agent is decided by the agent's ownership state and
    // the actor's LIVE membership row — not by the organization owner role this
    // route used to demand, which locked every ordinary member out of even the
    // private agent they own themselves.
    //
    // Asked here as well as inside the service so an unauthorized editor is
    // refused BEFORE the billed Ledger model-catalogue call, exactly as the
    // create route validates before spending on avatar generation. The service's
    // own check, taken under the policy lock against the row it writes, remains
    // the authoritative one.
    try {
      const editDecision = await resolveLiveEntitlementDecision(prisma, {
        organizationId: actorContext.tenant.organizationId,
        uoaIdentity: actorContext.actionContext.uoaIdentity,
        userId: actorContext.actor.actorId,
      }, ownerRosterDeps)
      if (editDecision.status === 'unavailable') {
        throw new UoaEntitlementAuthorizationError('unavailable')
      }
      await assertAgentFieldAuthority(
        prisma,
        {
          organizationId: actorContext.tenant.organizationId,
          teamId: actorContext.tenant.teamId,
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          userId: actorContext.actor.actorId,
        },
        existingAgent,
        {
          ...(body.ownerUserId === undefined ? {} : { ownerUserId: body.ownerUserId }),
          ...(body.todosEnabled === undefined ? {} : { todosEnabled: body.todosEnabled }),
        },
        editDecision.status === 'allowed' ? editDecision.entitlements : { kind: 'denied' },
      )
    } catch (error) {
      if (sendAgentOwnerAuthorityError(reply, error)) return reply
      if (sendAgentEditAuthorityError(reply, error)) return reply
      throw error
    }

    let agent
    let canonicalCore: Awaited<ReturnType<typeof writeCanonicalAgentCore>> | null = null
    try {
      // Validated as the RESULTING pair, not the patch, and against the agent's
      // owner-to-be rather than the editor: a subscription is the owner's to
      // spend. `modelSubscription` is returned explicitly so a Ledger selection
      // clears any previous pointer and the two can never disagree about which
      // lane this agent runs on.
      let modelSubscriptionId: string | null | undefined
      if (body.model !== undefined || body.provider !== undefined || body.modelSubscriptionId !== undefined) {
        const nextProvider = body.provider ?? existingAgent.provider
        const selection = await assertAgentModelSelection(prisma, {
          agentId: existingAgent.id,
          localInferenceBindingId: body.localInferenceBindingId ?? existingAgent.localInferenceBindingId,
          subscriptionSecrets: deps.subscriptionSecrets,
          actingUserId: actorContext.actor.actorId,
          ...(actorContext.actionContext.uoaIdentity
            ? { uoaIdentity: actorContext.actionContext.uoaIdentity } : {}),
          config: deps.config.model,
          ...(process.env.LEDGER_PUBLIC_URL
            ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
            : {}),
          model: body.model ?? existingAgent.model ?? undefined,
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
          // An agent already pinned to a pair the organisation later switched
          // off keeps running and keeps being editable; only a MOVE onto a
          // disabled pair is refused. Without this, disabling a model would
          // block renaming every agent on it.
          previousSelection: {
            model: existingAgent.model,
            provider: existingAgent.provider,
          },
          provider: nextProvider ?? undefined,
          requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
            actorContext,
            ledgerIdentity: deps.ledgerIdentity,
          }),
          teamId: existingAgent.teamId,
        })
        modelSubscriptionId = selection.modelSubscriptionId
      }
      // A migrated agent has no writable prompt columns. The exact field
      // authority above (and again in the core service) protects this human
      // action before FileService stages its new canonical Markdown bytes.
      if (body.systemPrompt !== undefined || body.speakingStyle !== undefined || body.instructionsVersion) {
        await coreKnowledge.buildViewer(actorContext)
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
        )
      }
      const recordPatch = { ...body }
      delete recordPatch.speakingStyle
      delete recordPatch.systemPrompt
      delete recordPatch.instructionsVersion
      agent = await updateAgentRecord(
        prisma,
        agentId,
        {
          organizationId: actorContext.tenant.organizationId,
          teamId: actorContext.tenant.teamId,
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          userId: actorContext.actor.actorId,
        },
        {
          ...recordPatch,
          ...(modelSubscriptionId === undefined ? {} : { modelSubscriptionId }),
          organizationId: actorContext.tenant.organizationId,
        },
        deps.config,
        ownerRosterDeps,
      )
    } catch (error) {
      if (sendAgentOwnerAuthorityError(reply, error)) return reply
      if (sendAgentEditAuthorityError(reply, error)) return reply
      if (sendProtectedPolicyError(reply, error)) return reply
      if (sendAgentManagementError(reply, error)) return reply
      if (sendAgentModelCatalogError(reply, error)) return reply
      if (sendAgentModelSelectionError(reply, error)) return reply
      throw error
    }
    if (!agent) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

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
      await realtimeHub.publishWs(
        await agentRealtimeScopes(prisma, { agentId, organizationId: actorContext.tenant.organizationId }),
        { data: { agentId: parseAgentId(agentId) }, event: 'agent.updated' },
      )
    }

    return createApiResponse(AgentRecordSchema.parse({
      ...agent,
      ...(canonicalCore ? {
        speakingStyle: canonicalCore.speakingStyle || null,
        systemPrompt: canonicalCore.systemPrompt,
      } : {}),
    }))
  })
}

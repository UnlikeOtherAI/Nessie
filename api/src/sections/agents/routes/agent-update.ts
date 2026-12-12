import type { FastifyInstance } from 'fastify'
import {
  canReadSpace,
  readCanonicalAgentCore,
  writeCanonicalAgentCore,
} from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { parseAgentId } from '@nessie/schemas'
import {
  assertAgentFieldAuthority,
  assertAgentModelSelection,
  ledgerAgentModelCatalogRequestHeaders,
} from '@nessie/team-admin'
import { z } from 'zod'

import { emitAuditEvent } from '../../../platform/audit.js'
import {
  createApiResponse,
  parseRequest,
  sendApiError,
  sendCreated,
} from '../../../platform/http.js'
import { createKnowledgeAccess } from '../../../routes/knowledge-base-access.js'
import {
  AgentRecordSchema,
  UpdateAgentBodySchema,
} from '../contracts/agents.js'
import type { AgentsSectionDeps } from '../deps.js'
import { migrateLegacyAgentCoreDocuments } from '../services/agent-core-documents.js'
import {
  cloneAgentRecord,
  updateAgentRecord,
} from '../services/agents.js'
import {
  sendAgentEditAuthorityError,
  sendAgentManagementError,
  sendAgentModelCatalogError,
  sendAgentModelSelectionError,
  sendProtectedPolicyError,
} from './agent-route-errors.js'

const AgentParamsSchema = z.object({ agentId: z.string().min(1) })

export const registerAgentUpdateRoutes = (
  app: FastifyInstance,
  deps: Pick<
    AgentsSectionDeps,
    | 'config'
    | 'fileService'
    | 'isAgentAccessibleToActor'
    | 'knowledgeProvider'
    | 'ledgerIdentity'
    | 'prisma'
    | 'realtimeHub'
    | 'requireActorContext'
    | 'sharedModelClient'
  >,
): void => {
  const {
    prisma,
    realtimeHub,
    requireActorContext,
    isAgentAccessibleToActor,
  } = deps

  const coreKnowledge = createKnowledgeAccess(deps)

  app.put('/:agentId', { config: { rateLimitBucket: 'agentWriteIp' } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const parsed = parseRequest(
      { body: UpdateAgentBodySchema, params: AgentParamsSchema },
      request,
      reply,
    )
    if (!parsed) {
      return reply
    }

    const { body, params: { agentId } } = parsed
    const existingAgent = await prisma.agent.findFirst({
      where: {
        id: agentId,
        organizationId: actorContext.tenant.organizationId,
      },
      select: {
        id: true,
        model: true,
        modelSubscriptionId: true,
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
      await assertAgentFieldAuthority(
        prisma,
        {
          organizationId: actorContext.tenant.organizationId,
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          userId: actorContext.actor.actorId,
        },
        existingAgent,
        {
          ...(body.ownerUserId === undefined ? {} : { ownerUserId: body.ownerUserId }),
          ...(body.todosEnabled === undefined ? {} : { todosEnabled: body.todosEnabled }),
        },
      )
    } catch (error) {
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
      if (body.model !== undefined || body.provider !== undefined) {
        const nextProvider = body.provider ?? existingAgent.provider
        const selection = await assertAgentModelSelection(prisma, {
          actingUserId: actorContext.actor.actorId,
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
      if (body.systemPrompt !== undefined || body.speakingStyle !== undefined) {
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
          },
        )
      }
      const recordPatch = { ...body }
      delete recordPatch.speakingStyle
      delete recordPatch.systemPrompt
      agent = await updateAgentRecord(
        prisma,
        agentId,
        {
          organizationId: actorContext.tenant.organizationId,
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          userId: actorContext.actor.actorId,
        },
        {
          ...recordPatch,
          ...(modelSubscriptionId === undefined ? {} : { modelSubscriptionId }),
          organizationId: actorContext.tenant.organizationId,
        },
      )
    } catch (error) {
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
        [
          { kind: 'organization', organizationId: actorContext.tenant.organizationId },
          { kind: 'agent', agentId: parseAgentId(agentId) },
        ],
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

  app.post(
    '/:agentId/clone',
    { config: { rateLimitBucket: 'agentWriteIp' } },
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) {
        return reply
      }

      const parsed = parseRequest({ params: AgentParamsSchema }, request, reply)
      if (!parsed) return reply
      const { agentId } = parsed.params
      if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
        sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
        return reply
      }

      const coreViewer = await coreKnowledge.buildViewer(actorContext)
      const coreReadDenied = new Error('Agent core document read denied')
      let sourceCore: Awaited<ReturnType<typeof readCanonicalAgentCore>>
      try {
        sourceCore = await readCanonicalAgentCore(prisma, deps.fileService, {
          agentId,
          authorize: async (document) => {
            const space = await coreKnowledge.provider.getSpace(
              actorContext.tenant.organizationId,
              document.spaceId,
            )
            if (!space
              || !canReadSpace(space, coreViewer)
              || !coreKnowledge.canReadVersion(coreViewer, document)) {
              throw coreReadDenied
            }
          },
          organizationId: actorContext.tenant.organizationId,
        })
      } catch (error) {
        if (error === coreReadDenied) {
          sendApiError(
            reply,
            403,
            'AGENT_CORE_DOCUMENT_READ_DENIED',
            'You cannot copy this agent’s core instructions',
          )
          return reply
        }
        throw error
      }

      const cloned = await cloneAgentRecord(
        prisma,
        agentId,
        actorContext.tenant.organizationId,
        actorContext.actor.actorId,
        sourceCore
          ? { speakingStyle: sourceCore.speakingStyle, systemPrompt: sourceCore.systemPrompt }
          : undefined,
      )
      if (!cloned) {
        sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
        return reply
      }

      await migrateLegacyAgentCoreDocuments(
        prisma,
        coreKnowledge.provider,
        deps.fileService,
        {
          agentId: cloned.id,
          attribution: attributionFromActorContext(actorContext),
          organizationId: actorContext.tenant.organizationId,
          ...(sourceCore
            ? {
                sourceDisclosure: Object.fromEntries(sourceCore.documents.map((document) => [
                  document.role,
                  {
                    basisScopes: document.basisScopes,
                    disclosureSources: document.disclosureSources,
                  },
                ])),
              }
            : {}),
          userId: actorContext.actor.actorId,
        },
      )

      return sendCreated(reply, AgentRecordSchema.parse(cloned))
    },
  )
}

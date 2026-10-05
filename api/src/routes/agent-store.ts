import { selectedTeamIdOf } from '@nessie/db'
import { canReadSpace, readCanonicalAgentCore } from '@nessie/knowledge'
import { getStoreApp } from '@nessie/mcp-manage'
import { loadThoughtDisclosureLineage } from '@nessie/memory'
import { attributionFromActorContext, loadLedgerIdentitySettings } from '@nessie/runtime'
import {
  AgentInstallBodySchema,
  AgentInstallPlanSchema,
  AgentInstallResultSchema,
  AgentListingDetailSchema,
  AgentListingItemTextSchema,
  AgentListingItemsResponseSchema,
  AgentStoreListQuerySchema,
  AgentStoreListResponseSchema,
  AgentStoreMineResponseSchema,
  AgentStorePublicationSchema,
  AgentStoreOriginSchema,
  AgentStorePublishableAgentsResponseSchema,
  AgentStoreRemoveBodySchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  AgentStoreError,
  buildInstallPlan,
  getAgentListing,
  getAgentStorePublication,
  installAgentListing,
  ledgerAgentModelCatalogRequestHeaders,
  listAgentListings,
  listListingItems,
  listMyListings,
  listPublishableAgents,
  readListingItemText,
  removeListing,
  resolveListingAvatar,
  withdrawListing,
  type AgentStoreDeps,
} from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { migrateLegacyAgentCoreDocuments } from '../services/agent-core-documents.js'
import { emitAuditEvent } from '../services/audit.js'
import { seedAgentStoreMemories } from '../services/agent-store-seeding.js'
import { enterKnowledgeInferenceActorContext } from '../services/knowledge-inference-origin.js'
import { resolveMemoryReadableScopeKeys } from '../services/memory-gate.js'
import {
  sendAgentManagementError,
  sendAgentModelCatalogError,
  sendAgentModelSelectionError,
  sendProtectedPolicyError,
} from './agent-route-errors.js'
import { createKnowledgeAccess, requestIds } from './knowledge-base-access.js'
import type { RouteDeps } from './types.js'
import { sendAttachmentDownload } from './uploads.js'

/**
 * The Agent Store's catalogue, adding an agent, and an agent's own store read
 * (docs/plans/2026-10-05-agent-store/03-architecture.md → "Routes"). Thin:
 * authenticate, parse with the contract's schema, call one function, map an
 * `AgentStoreError` to its status, emit the audit event. The selected team is
 * the session's (`tenant.teamId`), never a body or query value.
 */

export const createAgentStoreDeps = (deps: RouteDeps): AgentStoreDeps => {
  const { prisma } = deps
  const knowledge = createKnowledgeAccess(deps)
  const canReadAgentDocumentsHome = async (actor: AuthorizedActionContext, agentId: string): Promise<boolean> => {
    const home = await prisma.knowledgeSpace.findFirst({
      select: { id: true },
      where: { deletedAt: null, organizationId: actor.tenant.organizationId, ownerAgentId: agentId },
    })
    // The clone route reads an agent with no home the same way: nothing to refuse.
    if (!home) return true
    const [space, viewer] = await Promise.all([
      knowledge.provider.getSpace(actor.tenant.organizationId, home.id),
      knowledge.buildViewer(actor),
    ])
    return space !== null && canReadSpace(space, viewer)
  }
  const ledgerSigningConfigured = loadLedgerIdentitySettings() !== null
  return {
    canReadAgentDocumentsHome,
    files: deps.fileService,
    knowledge: knowledge.provider,
    ledgerSigningConfigured,
    modelCatalogue: async (actor) => ({
      config: deps.config.model,
      ...(process.env.LEDGER_PUBLIC_URL ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL } : {}),
      requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
        actorContext: actor, ledgerIdentity: deps.ledgerIdentity,
      }),
      subscriptionSecrets: deps.subscriptionSecrets ?? null,
    }),
    // The clone route's seam: provisioned first, then read through the space
    // and each version's disclosure basis as the publisher.
    readAgentCore: async (actor, agentId) => {
      await migrateLegacyAgentCoreDocuments(prisma, knowledge.provider, deps.fileService, {
        agentId,
        attribution: attributionFromActorContext(actor),
        organizationId: actor.tenant.organizationId,
        userId: actor.actor.actorId,
      })
      const viewer = await knowledge.buildViewer(actor)
      const denied = new AgentStoreError('AGENT_STORE_NOT_PUBLISHABLE', 'You cannot read this agent’s instructions.',
        { reason: 'not_yours_to_edit' })
      const core = await readCanonicalAgentCore(prisma, deps.fileService, {
        agentId,
        authorize: async (document) => {
          const space = await knowledge.provider.getSpace(actor.tenant.organizationId, document.spaceId)
          if (!space || !canReadSpace(space, viewer) || !knowledge.canReadVersion(viewer, document)) throw denied
        },
        organizationId: actor.tenant.organizationId,
      })
      if (!core) throw denied
      return { identity: core.systemPrompt, workingRules: core.speakingStyle }
    },
    // The one memory gate, then each memory's lineage held to it.
    readableMemoryIds: async (actor, agentId, thoughtIds) => {
      if (thoughtIds.length === 0) return new Set()
      const pool = deps.realtimeHub.pool
      const [readable, lineages] = await Promise.all([
        resolveMemoryReadableScopeKeys(prisma, pool, {
          agentId,
          organizationId: actor.tenant.organizationId,
          teamId: selectedTeamIdOf(actor.tenant),
          ...(actor.actionContext.uoaIdentity ? { uoaIdentity: actor.actionContext.uoaIdentity } : {}),
          userId: actor.actor.actorId,
        }),
        loadThoughtDisclosureLineage(pool, thoughtIds),
      ])
      const places = new Set(readable)
      return new Set(lineages.filter((lineage) => lineage.audienceType !== null && lineage.audienceId !== null
        && places.has(`${lineage.audienceType}:${lineage.audienceId}`)
        && lineage.sources.every((source) => places.has(`channel:${source.sourceChannelId}`)))
        .map((lineage) => lineage.thoughtId))
    },
    resolveAppNeeds: (actor, apps) => Promise.all(apps.map(async (app) => {
      const record = await getStoreApp(prisma, actor, app.catalogueKey)
      if (!record) {
        return { appSlug: null, catalogueKey: app.catalogueKey, name: app.name, state: 'unavailable' as const }
      }
      return {
        appSlug: record.slug,
        catalogueKey: app.catalogueKey,
        name: record.displayName,
        state: record.connections.some((connection) => connection.status === 'connected')
          ? 'connected' as const
          : 'connectable' as const,
      }
    })),
  }
}

/** An `AgentStoreError` answers with its own status and code; anything else is the caller's to rethrow. */
export const sendAgentStoreError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof AgentStoreError)) return false
  sendApiError(reply, error.statusCode, error.code, error.message, undefined, error.details)
  return true
}

const SlugParamsSchema = z.object({ slug: z.string().min(1).max(200) }).strict()
const ItemParamsSchema = z.object({ itemId: z.string().uuid(), slug: z.string().min(1).max(200) }).strict()
const AgentParamsSchema = z.object({ agentId: z.string().uuid() }).strict()

/** One route's call, with a refusal mapped to its status. */
export const handle = async <T>(
  reply: FastifyReply,
  run: () => Promise<T>,
): Promise<T | FastifyReply> => {
  try {
    return await run()
  } catch (error) {
    if (sendAgentStoreError(reply, error)) return reply
    throw error
  }
}

/** The actor and the parsed path, or null once the reply has said why not. */
export const actorAndParams = <TParams>(
  deps: Pick<RouteDeps, 'requireActorContext'>,
  request: FastifyRequest,
  reply: FastifyReply,
  schema: z.ZodType<TParams, z.ZodTypeDef, unknown>,
): { actor: AuthorizedActionContext; params: TParams } | null => {
  const actor = deps.requireActorContext(request, reply)
  if (!actor) return null
  const params = parseInput(schema, request.params, reply, 'params')
  return params ? { actor, params } : null
}

export const registerAgentStoreRoutes = (app: FastifyInstance, deps: RouteDeps, store: AgentStoreDeps): void => {
  const { prisma } = deps

  app.get('/api/agent-store/listings', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const query = parseInput(AgentStoreListQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    return createApiResponse(AgentStoreListResponseSchema.parse(await listAgentListings(prisma, actor, query)))
  })

  app.get('/api/agent-store/listings/:slug', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, SlugParamsSchema)
    if (!input) return reply
    return handle(reply, async () => createApiResponse(
      AgentListingDetailSchema.parse(await getAgentListing(prisma, store, input.actor, input.params.slug)),
    ))
  })

  app.get('/api/agent-store/listings/:slug/items', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, SlugParamsSchema)
    if (!input) return reply
    return handle(reply, async () => createApiResponse(
      AgentListingItemsResponseSchema.parse(await listListingItems(prisma, input.actor, input.params.slug)),
    ))
  })

  app.get('/api/agent-store/listings/:slug/items/:itemId', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, ItemParamsSchema)
    if (!input) return reply
    return handle(reply, async () => createApiResponse(AgentListingItemTextSchema.parse(
      await readListingItemText(prisma, input.actor, input.params.slug, input.params.itemId),
    )))
  })

  app.get('/api/agent-store/listings/:slug/avatar', async (request, reply) => {
    const startedAt = Date.now()
    const input = actorAndParams(deps, request, reply, SlugParamsSchema)
    if (!input) return reply
    return handle(reply, async () => {
      const picture = await resolveListingAvatar(prisma, store, input.actor, input.params.slug)
      const download = picture
        ? await deps.fileService.openDownload(picture.attachmentId, picture.organizationId)
        : null
      if (!download) {
        sendApiError(reply, 404, 'AGENT_STORE_LISTING_NOT_FOUND', 'This listing has no picture')
        return reply
      }
      return sendAttachmentDownload(request, reply, {
        ...download, attachment: { ...download.attachment, filename: 'agent-picture' },
      }, {
        attribution: attributionFromActorContext(input.actor),
        prisma,
        source: 'api.agent_store.listing_avatar',
        startedAt,
      })
    })
  })

  app.get('/api/agent-store/listings/:slug/install-plan', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, SlugParamsSchema)
    if (!input) return reply
    return handle(reply, async () => createApiResponse(
      AgentInstallPlanSchema.parse(await buildInstallPlan(prisma, store, input.actor, input.params.slug)),
    ))
  })

  app.post('/api/agent-store/listings/:slug/install', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, SlugParamsSchema)
    if (!input) return reply
    const body = parseInput(AgentInstallBodySchema, request.body, reply)
    if (!body) return reply
    try {
      // The knowledge writes that follow attribute their inference to this
      // person, as `POST /api/agents` arranges through its viewer.
      enterKnowledgeInferenceActorContext(input.actor)
      const installed = await installAgentListing(prisma, store, input.actor, input.params.slug, body)
      await seedAgentStoreMemories(deps, input.actor, installed.agentId).catch(() => undefined)
      await emitAuditEvent(prisma, {
        action: 'agent_listing.installed',
        actorContext: input.actor,
        metadata: { agentId: installed.agentId, versionId: installed.versionId, versionNumber: installed.versionNumber,
          written: installed.written },
        outcome: 'success',
        resourceId: installed.listingId,
        resourceType: 'agent_listing',
        ...requestIds(request),
      })
      await emitAuditEvent(prisma, {
        action: 'agent.created',
        actorContext: input.actor,
        metadata: {
          listingId: installed.listingId, ownerUserId: input.actor.actor.actorId, versionId: installed.versionId,
        },
        outcome: 'success',
        resourceId: installed.agentId,
        resourceType: 'agent',
      })
      return reply.code(201).send(createApiResponse(AgentInstallResultSchema.parse(installed)))
    } catch (error) {
      if (sendAgentStoreError(reply, error)) return reply
      if (sendProtectedPolicyError(reply, error)) return reply
      if (sendAgentManagementError(reply, error)) return reply
      if (sendAgentModelCatalogError(reply, error)) return reply
      if (sendAgentModelSelectionError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/agent-store/listings/:slug/withdraw', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, SlugParamsSchema)
    if (!input) return reply
    return handle(reply, async () => {
      const taken = await withdrawListing(prisma, store, input.actor, input.params.slug)
      if (taken.changed) {
        await emitAuditEvent(prisma, {
          action: 'agent_listing.withdrawn',
          actorContext: input.actor,
          metadata: { audience: taken.audience, publishedVersionId: taken.publishedVersionId },
          outcome: 'success',
          resourceId: taken.listingId,
          resourceType: 'agent_listing',
          ...requestIds(request),
        })
      }
      return reply.code(204).send()
    })
  })

  app.post('/api/agent-store/listings/:slug/remove', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, SlugParamsSchema)
    if (!input) return reply
    if (!(await deps.requireSuperAdmin(input.actor, reply))) return reply
    const body = parseInput(AgentStoreRemoveBodySchema, request.body, reply)
    if (!body) return reply
    return handle(reply, async () => {
      const taken = await removeListing(prisma, input.actor, input.params.slug, body.reason)
      await emitAuditEvent(prisma, {
        action: 'agent_listing.removed',
        actorContext: input.actor,
        metadata: { audience: taken.audience, publishedVersionId: taken.publishedVersionId },
        outcome: 'success',
        resourceId: taken.listingId,
        resourceType: 'agent_listing',
        ...requestIds(request),
      })
      return reply.code(204).send()
    })
  })

  app.get('/api/agent-store/mine', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    return createApiResponse(AgentStoreMineResponseSchema.parse(await listMyListings(prisma, store, actor)))
  })

  app.get('/api/agent-store/publishable-agents', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    return createApiResponse(
      AgentStorePublishableAgentsResponseSchema.parse(await listPublishableAgents(prisma, store, actor)),
    )
  })

  app.post('/api/agents/:agentId/store/load-learned', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, AgentParamsSchema)
    if (!input) return reply
    return handle(reply, async () => {
      await seedAgentStoreMemories(deps, input.actor, input.params.agentId)
      const publication = await getAgentStorePublication(prisma, store, input.actor, input.params.agentId)
      return createApiResponse(AgentStoreOriginSchema.parse(publication.origin))
    })
  })

  app.get('/api/agents/:agentId/store', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, AgentParamsSchema)
    if (!input) return reply
    return handle(reply, async () => createApiResponse(AgentStorePublicationSchema.parse(
      await getAgentStorePublication(prisma, store, input.actor, input.params.agentId),
    )))
  })
}

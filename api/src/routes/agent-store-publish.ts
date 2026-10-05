import {
  AgentStoreDraftBodySchema,
  AgentStoreDraftResultSchema,
  AgentStoreFindingDecisionBodySchema,
  AgentStoreInventorySchema,
  AgentStoreItemPatchSchema,
  AgentStorePublishResultSchema,
  AgentStoreVersionDetailSchema,
  AgentStoreVersionItemDetailSchema,
  AgentStoreVersionPatchSchema,
} from '@nessie/schemas'
import {
  buildPublishInventory,
  createDraftVersion,
  decideFinding,
  discardVersion,
  getVersionDetail,
  patchItem,
  patchVersion,
  prepareVersionAgain,
  publishOrSubmitVersion,
  readVersionItem,
  takeBackVersion,
  type AgentStoreDeps,
} from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { actorAndParams, handle } from './agent-store.js'
import { requestIds } from './knowledge-base-access.js'
import type { RouteDeps } from './types.js'

/**
 * Publishing an agent (docs/plans/2026-10-05-agent-store/03-architecture.md →
 * "Routes"): its inventory and a new draft, then the version a listing's
 * managers read, edit, decide on and publish. A version its reader does not
 * manage answers as a missing one. Every response is parsed with the
 * contract's schema before it leaves.
 */

const AgentParamsSchema = z.object({ agentId: z.string().uuid() }).strict()
const VersionParamsSchema = z.object({ versionId: z.string().uuid() }).strict()
const ItemParamsSchema = z.object({ itemId: z.string().uuid(), versionId: z.string().uuid() }).strict()
const FindingParamsSchema = z.object({ findingId: z.string().min(1).max(64), versionId: z.string().uuid() }).strict()

export const registerAgentStorePublishRoutes = (app: FastifyInstance, deps: RouteDeps, store: AgentStoreDeps): void => {
  const { prisma } = deps
  const detail = (value: unknown) => createApiResponse(AgentStoreVersionDetailSchema.parse(value))

  app.get('/api/agents/:agentId/store/inventory', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, AgentParamsSchema)
    if (!input) return reply
    return handle(reply, async () => createApiResponse(
      AgentStoreInventorySchema.parse(await buildPublishInventory(prisma, store, input.actor, input.params.agentId)),
    ))
  })

  app.post('/api/agents/:agentId/store/versions', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, AgentParamsSchema)
    if (!input) return reply
    const body = parseInput(AgentStoreDraftBodySchema, request.body, reply)
    if (!body) return reply
    return handle(reply, async () => {
      const draft = await createDraftVersion(prisma, store, input.actor, input.params.agentId, body)
      await emitAuditEvent(prisma, {
        action: 'agent_listing.draft_created',
        actorContext: input.actor,
        metadata: {
          agentId: input.params.agentId, audience: draft.audience, counts: draft.counts, number: draft.number,
          versionId: draft.versionId,
        },
        outcome: 'success',
        resourceId: draft.listingId,
        resourceType: 'agent_listing',
        ...requestIds(request),
      })
      return reply.code(201).send(createApiResponse(AgentStoreDraftResultSchema.parse(draft)))
    })
  })

  app.get('/api/agent-store/versions/:versionId', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, VersionParamsSchema)
    if (!input) return reply
    return handle(reply, async () => detail(await getVersionDetail(prisma, store, input.actor, input.params.versionId)))
  })

  app.patch('/api/agent-store/versions/:versionId', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, VersionParamsSchema)
    if (!input) return reply
    const body = parseInput(AgentStoreVersionPatchSchema, request.body, reply)
    if (!body) return reply
    return handle(reply, async () =>
      detail(await patchVersion(prisma, store, input.actor, input.params.versionId, body)))
  })

  app.delete('/api/agent-store/versions/:versionId', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, VersionParamsSchema)
    if (!input) return reply
    return handle(reply, async () => {
      await discardVersion(prisma, store, input.actor, input.params.versionId)
      return reply.code(204).send()
    })
  })

  app.post('/api/agent-store/versions/:versionId/prepare', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, VersionParamsSchema)
    if (!input) return reply
    return handle(reply, async () =>
      detail(await prepareVersionAgain(prisma, store, input.actor, input.params.versionId)))
  })

  app.post('/api/agent-store/versions/:versionId/publish', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, VersionParamsSchema)
    if (!input) return reply
    return handle(reply, async () => {
      const outcome = await publishOrSubmitVersion(prisma, store, input.actor, input.params.versionId)
      await emitAuditEvent(prisma, {
        action: outcome.status === 'published' ? 'agent_listing.published' : 'agent_listing.submitted',
        actorContext: input.actor,
        metadata: {
          audience: outcome.audience, counts: outcome.counts, gateDigest: outcome.gateDigest, number: outcome.number,
          versionId: outcome.versionId,
        },
        outcome: 'success',
        resourceId: outcome.listingId,
        resourceType: 'agent_listing',
        ...requestIds(request),
      })
      return createApiResponse(AgentStorePublishResultSchema.parse(outcome))
    })
  })

  app.post('/api/agent-store/versions/:versionId/take-back', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, VersionParamsSchema)
    if (!input) return reply
    return handle(reply, async () => {
      const taken = await takeBackVersion(prisma, store, input.actor, input.params.versionId)
      await emitAuditEvent(prisma, {
        action: 'agent_listing.taken_back',
        actorContext: input.actor,
        metadata: { audience: taken.detail.audience, number: taken.detail.number, versionId: taken.detail.id },
        outcome: 'success',
        resourceId: taken.listingId,
        resourceType: 'agent_listing',
        ...requestIds(request),
      })
      return detail(taken.detail)
    })
  })

  app.get('/api/agent-store/versions/:versionId/items/:itemId', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, ItemParamsSchema)
    if (!input) return reply
    return handle(reply, async () => createApiResponse(AgentStoreVersionItemDetailSchema.parse(
      await readVersionItem(prisma, store, input.actor, input.params.versionId, input.params.itemId),
    )))
  })

  app.patch('/api/agent-store/versions/:versionId/items/:itemId', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, ItemParamsSchema)
    if (!input) return reply
    const body = parseInput(AgentStoreItemPatchSchema, request.body, reply)
    if (!body) return reply
    return handle(reply, async () =>
      detail(await patchItem(prisma, store, input.actor, input.params.versionId, input.params.itemId, body)))
  })

  app.put('/api/agent-store/versions/:versionId/findings/:findingId/decision', async (request, reply) => {
    const input = actorAndParams(deps, request, reply, FindingParamsSchema)
    if (!input) return reply
    const body = parseInput(AgentStoreFindingDecisionBodySchema, request.body, reply)
    if (!body) return reply
    return handle(reply, async () =>
      detail(await decideFinding(prisma, store, input.actor, input.params.versionId, input.params.findingId, body)))
  })
}

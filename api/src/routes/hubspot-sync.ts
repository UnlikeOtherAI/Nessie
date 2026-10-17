import {
  HubSpotSyncConfigSchema,
  HubSpotSyncConnectSchema,
  HubSpotSyncDecisionSchema,
  HubSpotSyncDirectionSchema,
  HubSpotSyncGroupSchema,
  HubSpotSyncRecordSchema,
  HubSpotSyncSchemasSchema,
  HubSpotSyncCandidatesSchema,
} from '@nessie/schemas'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { sendUoaAuthorityError } from '../lib/uoa-authority-errors.js'
import { CustomerProviderError } from '../services/comms/customer-provider.js'
import {
  connectSync,
  disconnectSync,
  saveSyncConfig,
  syncProviders,
  syncSettings,
  type SyncDependencies,
} from '../services/hubspot-sync/configuration.js'
import { withCompanyContext } from '../services/hubspot-sync/company-context.js'
import { listSyncItems, providerFields, reviewSyncItem } from '../services/hubspot-sync/preview.js'
import { exposedRecord, HubSpotSyncError, otherSide } from '../services/hubspot-sync/protocol.js'
import { startSyncRun, transitionSyncRun, resolveSyncRun } from '../services/hubspot-sync/runs.js'
import { prepareSyncFields, readSyncSchemas, stepSyncRun } from '../services/hubspot-sync/runner.js'
import { resolveSyncScope, runDto } from '../services/hubspot-sync/scope.js'
import { requireMailMutationRequest } from './connected-mail.js'
import { deepCrmConnectionFor } from './comms/customer-read.js'
import type { RouteDeps } from './types.js'

const Team = z.object({ teamId: z.string().uuid() }).strict()
const Run = Team.extend({ runId: z.string().uuid() })
const Item = Run.extend({ itemId: z.string().uuid() })
const Empty = z.object({}).strict()
const ItemsQuery = z.object({ cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(10).max(100).default(10),
  direction: z.literal('forward').optional() }).strict()
const GroupQuery = z.object({ group: HubSpotSyncGroupSchema }).strict()
const Prepare = GroupQuery.extend({ direction: HubSpotSyncDirectionSchema })
const Action = z.object({ action: z.enum(['apply', 'stop', 'resume', 'adopt']) }).strict()
const Decision = z.union([HubSpotSyncDecisionSchema, z.object({ action: z.literal('refresh') }).strict()])
const Search = z
  .object({
    query: z.string().trim().min(1).max(200).optional(),
    recordId: z.string().min(1).max(200).optional(),
  })
  .strict()
  .refine((value) => Boolean(value.query) !== Boolean(value.recordId), 'Choose a search or a record ID.')

const sendSyncFailure = (reply: FastifyReply, error: unknown) => {
  if (error instanceof HubSpotSyncError) {
    if (error.retryAfterSeconds) reply.header('Retry-After', error.retryAfterSeconds)
    return sendApiError(reply, error.status, error.code, error.code)
  }
  if (error instanceof CustomerProviderError)
    return sendApiError(reply, 502, `CRM_${error.code}`, 'CRM access could not be confirmed.')
  if (sendUoaAuthorityError(reply, error)) return reply
  throw error
}

export type HubSpotSyncRouteDeps = Pick<RouteDeps,
  'prisma' | 'encryptionKeyRing' | 'requireActorContext' | 'sharedModelClient'>
  & Parameters<typeof requireMailMutationRequest>[2]
  & Parameters<typeof deepCrmConnectionFor>[0]

/** User-only setup and execution. The worker and paired-agent tools cannot enter here. */
export const registerHubSpotSyncRoutes = (
  app: FastifyInstance,
  deps: HubSpotSyncRouteDeps,
  overrides: Partial<SyncDependencies> = {},
): void => {
  const service: SyncDependencies = {
    prisma: deps.prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrm: deepCrmConnectionFor(deps),
    ...overrides,
  }
  app.get('/api/hubspot-sync', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !parseInput(Empty, request.query, reply, 'query')) return reply
    try {
      return createApiResponse(await syncSettings(service, actor))
    } catch (error) {
      return sendSyncFailure(reply, error)
    }
  })
  app.post('/api/hubspot-sync/:teamId/connection', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Team, request.params, reply, 'params')
    const body = parseInput(HubSpotSyncConnectSchema, request.body, reply)
    if (!params || !body) return reply
    try {
      await connectSync(service, await resolveSyncScope(deps.prisma, actor, params.teamId), body)
      return createApiResponse({ connected: true })
    } catch (error) {
      return sendSyncFailure(reply, error)
    }
  })
  app.delete('/api/hubspot-sync/:teamId/connection', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const params = parseInput(Team, request.params, reply, 'params')
    if (!params) return reply
    try {
      await disconnectSync(service, await resolveSyncScope(deps.prisma, actor, params.teamId))
      return createApiResponse({ connected: false })
    } catch (error) {
      return sendSyncFailure(reply, error)
    }
  })
  app.put('/api/hubspot-sync/:teamId/config', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Team, request.params, reply, 'params')
    const body = parseInput(HubSpotSyncConfigSchema, request.body, reply)
    if (!params || !body) return reply
    try {
      await saveSyncConfig(
        service,
        await resolveSyncScope(deps.prisma, actor, params.teamId),
        HubSpotSyncConfigSchema.parse(body),
      )
      return createApiResponse(HubSpotSyncConfigSchema.parse(body))
    } catch (error) {
      return sendSyncFailure(reply, error)
    }
  })
  app.get('/api/hubspot-sync/:teamId/schema', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(Team, request.params, reply, 'params')
    const query = parseInput(GroupQuery, request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    try {
      return createApiResponse(
        HubSpotSyncSchemasSchema.parse(
          await readSyncSchemas(
            service,
            await resolveSyncScope(deps.prisma, actor, params.teamId),
            query.group,
          ),
        ),
      )
    } catch (error) {
      return sendSyncFailure(reply, error)
    }
  })
  app.post('/api/hubspot-sync/:teamId/prepare', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Team, request.params, reply, 'params')
    const body = parseInput(Prepare, request.body, reply)
    if (!params || !body) return reply
    try {
      await prepareSyncFields(
        service,
        await resolveSyncScope(deps.prisma, actor, params.teamId),
        body.group,
        body.direction,
      )
      return createApiResponse({ prepared: true })
    } catch (error) {
      return sendSyncFailure(reply, error)
    }
  })
  app.post('/api/hubspot-sync/:teamId/runs', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const params = parseInput(Team, request.params, reply, 'params')
    if (!params) return reply
    try {
      const run = await startSyncRun(service, await resolveSyncScope(deps.prisma, actor, params.teamId))
      return createApiResponse(await runDto(deps.prisma, run, actor.actor.actorId))
    } catch (error) {
      return sendSyncFailure(reply, error)
    }
  })
  app.post('/api/hubspot-sync/:teamId/runs/:runId/step', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const params = parseInput(Run, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(
        await stepSyncRun(
          service,
          await resolveSyncScope(deps.prisma, actor, params.teamId),
          params.runId,
          deps.sharedModelClient,
        ),
      )
    } catch (error) {
      return sendSyncFailure(reply, error)
    }
  })
  app.post('/api/hubspot-sync/:teamId/runs/:runId/action', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Run, request.params, reply, 'params')
    const body = parseInput(Action, request.body, reply)
    if (!params || !body) return reply
    try {
      const run = await transitionSyncRun(
        service,
        await resolveSyncScope(deps.prisma, actor, params.teamId),
        params.runId,
        body.action,
      )
      return createApiResponse(await runDto(deps.prisma, run, actor.actor.actorId))
    } catch (error) {
      return sendSyncFailure(reply, error)
    }
  })
  app.get('/api/hubspot-sync/:teamId/runs/:runId/items', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(Run, request.params, reply, 'params')
    const query = parseInput(ItemsQuery, request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    try {
      return createApiResponse(
        await listSyncItems(
          service,
          await resolveSyncScope(deps.prisma, actor, params.teamId),
          params.runId,
          query.cursor,
          query.limit,
        ),
      )
    } catch (error) {
      return sendSyncFailure(reply, error)
    }
  })
  app.post('/api/hubspot-sync/:teamId/runs/:runId/items/:itemId/decision', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Item, request.params, reply, 'params')
    const body = parseInput(Decision, request.body, reply)
    if (!params || !body) return reply
    try {
      await reviewSyncItem(
        service,
        await resolveSyncScope(deps.prisma, actor, params.teamId),
        params.runId,
        params.itemId,
        body.action === 'refresh' ? 'refresh' : HubSpotSyncDecisionSchema.parse(body),
      )
      return createApiResponse({ reviewed: true })
    } catch (error) {
      return sendSyncFailure(reply, error)
    }
  })
  app.get('/api/hubspot-sync/:teamId/runs/:runId/items/:itemId/candidates', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(Item, request.params, reply, 'params')
    const query = parseInput(Search, request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    try {
      const scope = await resolveSyncScope(deps.prisma, actor, params.teamId)
      const run = await resolveSyncRun(service, scope, params.runId)
      const item = await deps.prisma.hubspotSyncItem.findFirst({
        where: { id: params.itemId, runId: run.id },
      })
      if (!item) throw new HubSpotSyncError('SYNC_ITEM_NOT_FOUND', 404)
      const group = HubSpotSyncGroupSchema.parse(item.objectGroup)
      const side = otherSide(z.enum(['hubspot', 'deepcrm']).parse(item.sourceSide))
      const provider = (await syncProviders(service, scope))[side]
      const fields = providerFields(run, group, side)
      const single = query.recordId ? await provider.get(group, query.recordId, fields) : null
      const page = query.query
        ? await provider.search(group, query.query, fields)
        : { records: single ? [single] : [], nextCursor: null }
      return createApiResponse(
        HubSpotSyncCandidatesSchema.parse({
          records: await Promise.all(
            page.records.map(async (record) =>
              HubSpotSyncRecordSchema.parse(exposedRecord(await withCompanyContext(record, group, provider))),
            ),
          ),
          incomplete: Boolean(page.nextCursor),
        }),
      )
    } catch (error) {
      return sendSyncFailure(reply, error)
    }
  })
}

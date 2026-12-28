import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createMcpSecretResolver, devT3Connection, linkedThreadLog } from '@nessie/mcp-manage'
import {
  callT3LocalBridge, readT3LocalBridgeStatus, readT3SessionLists, refreshT3OrganizeList,
} from '@nessie/executor-manage'
import { T3LocalThreadIdSchema, type AuthorizedActionContext, type T3LocalBridgeOperation } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { recordAgentSteeringNotice } from '../services/dev-session-steering-notice.js'
import {
  activeRunIdFromProjection,
  asRecord,
  mergeT3Providers,
  projectFlatMessages,
  resolveAuthorizedT3Link,
  sendViaAuthorizedT3Link,
  summarizeT3Runs,
  summarizeT3Thread,
  type FlatMessage,
  type ProviderOption,
} from '../services/dev-t3-local-session.js'
import { canReadTicket, withT3OrganizeAccess } from '../services/dev-thread-organize.js'
import type { RouteDeps } from './types.js'

const ThreadParamsSchema = z.object({ id: z.string().uuid(), threadId: T3LocalThreadIdSchema })
const HistoryQuerySchema = z.object({
  cursor: z.string().min(1).max(4096),
  view: z.enum(['conversation', 'activity', 'work']).optional(),
  throughEntryId: z.string().min(1).max(1024).optional(),
}).strict()
/** The catalogue a phone already holds, by its key; empty asks for it. */
const DetailQuerySchema = z.object({ catalog: z.string().max(64).optional() })
const ModelSchema = z.object({
  provider: z.string().min(1).max(60),
  model: z.string().min(1).max(120),
  options: z.array(z.object({
    id: z.string().min(1).max(120), value: z.union([z.string().max(1024), z.boolean()]),
  }).strict()).max(40).optional(),
}).strict()
const FavoritesBodySchema = z.object({
  changes: z.array(z.object({
    provider: z.string().min(1).max(60), model: z.string().min(1).max(200), favorite: z.boolean(),
  }).strict()).min(1).max(20),
}).strict()
const SendBodySchema = ModelSchema.partial().extend({
  message: z.string().min(1).max(32_000),
  runtimeMode: z.enum(['approval-required', 'auto-accept-edits', 'auto', 'full-access']).optional(),
  steer: z.boolean().optional(),
  mode: z.enum(['auto', 'steer', 'queue', 'start']).optional(),
  targetRunId: z.string().min(1).max(256).optional(),
  clientActionId: z.string().min(1).max(120).optional(),
}).strict()
const InterruptBodySchema = z.object({
  runId: z.string().min(1).max(256).optional(),
  force: z.boolean().optional(),
  reason: z.string().min(1).max(500).optional(),
}).strict()
const RespondBodySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('respond'),
    requestId: z.string().min(1).max(1024),
    decision: z.enum(['accept', 'acceptForSession', 'acceptAlways', 'decline', 'cancel']).optional(),
    feedback: z.string().max(4_000).optional(),
    answers: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
  }).strict(),
  z.object({ kind: z.literal('dismiss'), requestId: z.string().min(1).max(1024) }).strict(),
])
export function registerDevT3LocalSessionRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const local = <T>(actor: AuthorizedActionContext, id: string, operation: T3LocalBridgeOperation) =>
    callT3LocalBridge<T>(deps.prisma, deps.encryptionKeyRing, actor, id,
      (tx, link) => canReadTicket(deps, actor, link, tx), operation)

  app.get('/api/v1/executors/:id/t3-sessions/:threadId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ThreadParamsSchema, request.params, reply)
    if (!params) return reply
    const query = parseInput(DetailQuerySchema, request.query, reply)
    if (!query) return reply
    reply.header('Cache-Control', 'no-store')
    const [lists, initialBridgeStatus, authorized] = await Promise.all([
      readT3SessionLists(deps.prisma, deps.encryptionKeyRing, actor, params.id),
      readT3LocalBridgeStatus(deps.prisma, actor, params.id),
      resolveAuthorizedT3Link(deps, actor, params.id, params.threadId),
    ])
    let bridgeStatus = initialBridgeStatus
    const first = lists[0]
    if (first?.enabled && first.available && !first.snapshot) {
      const refreshed = await refreshT3OrganizeList(deps.prisma, deps.encryptionKeyRing, actor, first, params.threadId)
      if (refreshed) lists[0] = refreshed
      bridgeStatus = await readT3LocalBridgeStatus(deps.prisma, actor, params.id)
    }
    const [list] = await withT3OrganizeAccess(deps, actor, lists, params.threadId)
    if (!list) return sendApiError(reply, 404, 'EXECUTOR_NOT_FOUND', 'Computer is unavailable.')
    const row = list.snapshot?.rows.find(candidate => candidate.id === params.threadId) ?? null
    if (!list.enabled) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Session was not found on this computer.')
    }
    if (!row && !authorized) {
      // Without the computer's list nothing says the session is gone, so a reader keeps what it saved.
      return list.snapshot
        ? sendApiError(reply, 404, 'NOT_FOUND', 'Session was not found on this computer.')
        : sendApiError(reply, 503, 'COMPUTER_NOT_ANSWERING', 'This computer is not answering.')
    }

    let liveProviders: ProviderOption[] = []
    let catalogue: { catalogKey?: string; catalog?: unknown } = {}
    let items: unknown[] = []
    let messages: FlatMessage[] = []
    let runs: ReturnType<typeof summarizeT3Runs> = []
    let runtimeRequests: unknown[] = []
    let thread: ReturnType<typeof summarizeT3Thread> = null
    let snapshotSequence: number | null = null
    let historyCursor: string | null = null
    let hasMoreHistory = false
    let bridgeEnvironmentId: string | null = bridgeStatus.environmentId
    let bridgeError: string | null = null
    // The phone apps word the reason from the code; the sentence is English.
    let bridgeErrorCode: string | null = null
    let loadedViaBridge = false
    let canControl = false

    const agentPromise = authorized?.link ? deps.prisma.agent.findUnique({
      where: { id: authorized.link.agentId }, select: { id: true, name: true },
    }) : Promise.resolve(null)
    const writerCountPromise = authorized?.link.threadId && authorized.env?.instanceId && !authorized.link.fencedAt
      ? deps.prisma.devTicketWriter.count({ where: { id: authorized.link.id } })
      : Promise.resolve(1)

    if (bridgeStatus.ready && row) {
      const bridgeRes = await local<{
        environmentId?: string
        snapshot?: Record<string, unknown>
        providers?: ProviderOption[]
        catalog?: unknown
        catalogKey?: string
      }>(actor, params.id, {
        kind: 'bounded_snapshot',
        threadId: params.threadId,
        includeConfig: true,
      })
      if (bridgeRes.ok && bridgeRes.data) {
        loadedViaBridge = true
        canControl = bridgeRes.canControl
        bridgeEnvironmentId = bridgeRes.data.environmentId ?? bridgeRes.environmentId
        liveProviders = Array.isArray(bridgeRes.data.providers) ? bridgeRes.data.providers : []
        const { catalog, catalogKey } = bridgeRes.data
        if (query.catalog !== undefined && catalog && catalogKey) {
          catalogue = { catalogKey, ...(query.catalog === catalogKey ? {} : { catalog }) }
        }
        const snap = asRecord(bridgeRes.data.snapshot)
        const projection = asRecord(snap?.projection)
        snapshotSequence = typeof snap?.snapshotSequence === 'number' ? snap.snapshotSequence : null
        historyCursor = typeof snap?.historyCursor === 'string' ? snap.historyCursor : null
        hasMoreHistory = snap?.hasMoreHistory === true
        items = Array.isArray(projection?.visibleTurnItems) ? projection.visibleTurnItems : []
        runs = summarizeT3Runs(projection)
        runtimeRequests = Array.isArray(projection?.runtimeRequests) ? projection.runtimeRequests : []
        thread = summarizeT3Thread(projection)
        messages = projectFlatMessages(items)
      } else if (!bridgeRes.ok) {
        if ([401, 403, 404, 410].includes(bridgeRes.status) && !authorized) {
          return sendApiError(reply, 404, 'NOT_FOUND', 'Session was not found on this computer.')
        }
        bridgeError = bridgeRes.error
        bridgeErrorCode = bridgeRes.code
      }
    }

    let loadedViaLink = false
    if (!loadedViaBridge && authorized?.link.threadId && authorized.env?.instanceId) {
      try {
        const { client } = await devT3Connection(
          deps.prisma,
          createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
          actor.tenant.organizationId,
          authorized.env.instanceId,
          null,
        )
        const log = await linkedThreadLog(deps.prisma, client, authorized.link, { limit: 60 }, null)
        messages = log.entries.map(entry => ({ id: entry.id, kind: entry.kind, text: entry.text, at: entry.at }))
        loadedViaLink = true
      } catch { /* Fall back to snapshot metadata when live T3 relay is unreachable. */ }
    }

    if (loadedViaLink) {
      bridgeError = null
      bridgeErrorCode = null
    } else if (!loadedViaBridge && !bridgeError) {
      bridgeError = 'Nessie Computer is not connected to this T3 session.'
      bridgeErrorCode = 'bridge_unavailable'
    }
    const providers = mergeT3Providers(liveProviders, list.snapshot?.rows ?? [])
    const [agent, writerCount] = await Promise.all([agentPromise, writerCountPromise])
    const canSendLinked = Boolean(authorized?.link.threadId && authorized.env?.instanceId
      && !authorized.link.fencedAt && writerCount === 0)
    return createApiResponse({
      executorId: list.executorId,
      machineLabel: list.label,
      environmentId: bridgeEnvironmentId ?? list.snapshot?.environmentId ?? null,
      threadId: params.threadId,
      session: row,
      thread,
      providers,
      ...catalogue,
      messages,
      items,
      runs,
      runtimeRequests,
      snapshotSequence,
      historyCursor,
      hasMoreHistory,
      bridgeReady: loadedViaBridge,
      bridgeError,
      bridgeErrorCode,
      launchingAgent: agent,
      canSend: Boolean(list.available && (loadedViaBridge ? canControl : loadedViaLink && canSendLinked)),
    })
  })

  app.get('/api/v1/executors/:id/t3-sessions/:threadId/history', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ThreadParamsSchema, request.params, reply)
    if (!params) return reply
    const query = parseInput(HistoryQuerySchema, request.query, reply)
    if (!query) return reply
    reply.header('Cache-Control', 'no-store')
    const result = await local<Record<string, unknown>>(
      actor, params.id,
      {
        kind: 'history_page',
        threadId: params.threadId,
        cursor: query.cursor,
        ...(query.view ? { view: query.view } : {}),
        ...(query.throughEntryId ? { throughEntryId: query.throughEntryId } : {}),
      },
    )
    if (!result.ok) return sendApiError(reply, result.status, result.code.toUpperCase(), result.error)
    const page = asRecord(result.data)
    const items = Array.isArray(page?.items) ? page.items : []
    return createApiResponse({
      snapshotSequence: typeof page?.snapshotSequence === 'number' ? page.snapshotSequence : null,
      items,
      messages: projectFlatMessages(items),
      nextCursor: typeof page?.nextCursor === 'string' ? page.nextCursor : null,
      hasMoreHistory: page?.hasMoreHistory === true,
    })
  })

  app.get('/api/v1/executors/:id/t3-sessions/:threadId/items', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ThreadParamsSchema, request.params, reply)
    if (!params) return reply
    const query = parseInput(
      z.object({ itemId: z.string().min(1).max(1024) }).strict(),
      request.query,
      reply,
    )
    if (!query) return reply
    reply.header('Cache-Control', 'no-store')
    const result = await local<{ item?: unknown }>(
      actor, params.id,
      { kind: 'turn_item', threadId: params.threadId, itemId: query.itemId },
    )
    if (!result.ok) return sendApiError(reply, result.status, result.code.toUpperCase(), result.error)
    return createApiResponse({ item: result.data?.item ?? null })
  })

  app.post('/api/v1/executors/:id/t3-sessions/:threadId/send', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ThreadParamsSchema, request.params, reply)
    if (!params) return reply
    const body = parseInput(SendBodySchema, request.body, reply)
    if (!body) return reply
    const lists = await readT3SessionLists(deps.prisma, deps.encryptionKeyRing, actor, params.id)
    const [bridgeStatus, authorized] = await Promise.all([
      readT3LocalBridgeStatus(deps.prisma, actor, params.id),
      resolveAuthorizedT3Link(deps, actor, params.id, params.threadId),
    ])
    const list = lists[0]
    if (!list) return sendApiError(reply, 404, 'EXECUTOR_NOT_FOUND', 'Computer is unavailable.')
    if (!list.enabled) return sendApiError(reply, 404, 'NOT_FOUND', 'This session is unavailable.')
    if (!list.available) {
      return sendApiError(reply, 409, 'COMPUTER_PAUSED', 'This computer is paused or unavailable for work.')
    }

    if (bridgeStatus.ready && list.snapshot?.rows.some(row => row.id === params.threadId)) {
      let targetRunId = body.targetRunId ?? null
      const row = list.snapshot?.rows.find(candidate => candidate.id === params.threadId)
      if (!targetRunId && body.mode !== 'start' && body.mode !== 'queue'
        && (body.steer || body.mode === 'steer' || row?.running)) {
        const snapRes = await local<{ snapshot?: Record<string, unknown> }>(
          actor, params.id,
          { kind: 'bounded_snapshot', threadId: params.threadId, includeConfig: false },
        )
        if (!snapRes.ok) return sendApiError(reply, snapRes.status, snapRes.code.toUpperCase(), snapRes.error)
        targetRunId = activeRunIdFromProjection(asRecord(asRecord(snapRes.data?.snapshot)?.projection))
      }
      if (body.mode === 'steer' && !targetRunId) {
        return sendApiError(reply, 409, 'NO_ACTIVE_RUN', 'This run has ended. Refresh the session and try again.')
      }
      const commandId = body.clientActionId ? `nessie-${body.clientActionId}` : randomUUID()
      const dispatchMode = body.mode === 'queue'
        ? { type: 'queue_after_active' as const }
        : targetRunId && body.mode !== 'start'
          ? { type: 'steer_active' as const, targetRunId }
          : { type: 'start_immediately' as const }
      const modelSelection = body.provider && body.model
        ? { instanceId: body.provider, model: body.model, ...(body.options ? { options: body.options } : {}) }
        : undefined
      if (body.runtimeMode) {
        const mode = await local(actor, params.id, { kind: 'dispatch', command: {
          type: 'thread.runtime-mode.set', commandId: `${commandId}-mode`, threadId: params.threadId,
          runtimeMode: body.runtimeMode,
        } })
        if (!mode.ok) return sendApiError(reply, mode.status, mode.code.toUpperCase(), mode.error)
      }
      const dispatchRes = await local(actor, params.id, {
        kind: 'dispatch',
        command: {
          type: 'message.dispatch',
          commandId,
          createdBy: 'user',
          creationSource: 'web',
          threadId: params.threadId,
          messageId: commandId,
          text: body.message,
          attachments: [],
          deliveryIntent: dispatchMode.type === 'steer_active' ? 'steer' : 'auto',
          ...(modelSelection ? { modelSelection } : {}),
          dispatchMode,
        },
      })
      if (!dispatchRes.ok) {
        return sendApiError(reply, dispatchRes.status, dispatchRes.code.toUpperCase(), dispatchRes.error)
      }
      let notifiedAgents = 0
      if (authorized?.link) {
        const notice = await recordAgentSteeringNotice(deps.prisma, {
          organizationId: actor.tenant.organizationId,
          teamId: actor.tenant.teamId,
          executorId: list.executorId,
          sessionId: params.threadId,
          source: 't3',
          steeredByUserId: actor.actor.actorId,
          admittedLinkId: authorized.link.id,
          requestKey: commandId,
          message: body.message,
          provider: body.provider,
          model: body.model,
        }).catch(() => ({ notifiedThreads: 0 }))
        notifiedAgents = notice.notifiedThreads
      }
      return createApiResponse({ delivered: true, notifiedAgents, steeredAt: new Date().toISOString() })
    }

    // The linked transport has no queue or run-targeted dispatch. Never turn a
    // local follow-up into an immediate message when the bridge goes away.
    if (body.mode === 'queue' || body.mode === 'steer' || body.steer || body.targetRunId
      || !authorized?.link.threadId || !authorized.env?.instanceId) {
      return sendApiError(
        reply, 503, 'BRIDGE_UNAVAILABLE',
        'Update or start Nessie Computer on this machine to interact with this local T3 session.',
      )
    }
    if (authorized.link.fencedAt || await deps.prisma.devTicketWriter.count({ where: { id: authorized.link.id } })) {
      return sendApiError(reply, 409, 'SESSION_READ_ONLY', 'Use the ticket to continue this session.')
    }
    return createApiResponse(
      await sendViaAuthorizedT3Link(deps, actor, authorized, list.executorId, params.threadId, body),
    )
  })

  // A model of the same account is the session's from the moment it is picked, as in T3.
  app.put('/api/v1/executors/:id/t3-sessions/:threadId/model', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ThreadParamsSchema, request.params, reply)
    if (!params) return reply
    const body = parseInput(ModelSchema, request.body, reply)
    if (!body) return reply
    const { provider: instanceId, ...selection } = body
    const result = await local(actor, params.id, { kind: 'dispatch', command: {
      type: 'thread.model-selection.set', commandId: randomUUID(), threadId: params.threadId,
      modelSelection: { instanceId, ...selection },
    } })
    if (!result.ok) return sendApiError(reply, result.status, result.code.toUpperCase(), result.error)
    return createApiResponse({ saved: true })
  })

  app.post('/api/v1/executors/:id/t3-sessions/:threadId/favorites', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ThreadParamsSchema, request.params, reply)
    if (!params) return reply
    const body = parseInput(FavoritesBodySchema, request.body, reply)
    if (!body) return reply
    const result = await local(actor, params.id, {
      kind: 'favorites', threadId: params.threadId, changes: body.changes,
    })
    if (!result.ok) return sendApiError(reply, result.status, result.code.toUpperCase(), result.error)
    return createApiResponse({ saved: true })
  })

  app.post('/api/v1/executors/:id/t3-sessions/:threadId/interrupt', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ThreadParamsSchema, request.params, reply)
    if (!params) return reply
    const body = parseInput(InterruptBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    const result = body.force || !body.runId
      ? await local(actor, params.id, {
          kind: 'force_stop', threadId: params.threadId,
        })
      : await local(actor, params.id, {
          kind: 'dispatch',
          command: {
            type: 'run.interrupt', commandId: randomUUID(), threadId: params.threadId, runId: body.runId,
            ...(body.reason ? { reason: body.reason } : {}),
          },
        })
    if (!result.ok) return sendApiError(reply, result.status, result.code.toUpperCase(), result.error)
    return createApiResponse({ interrupted: true })
  })

  app.post('/api/v1/executors/:id/t3-sessions/:threadId/respond', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ThreadParamsSchema, request.params, reply)
    if (!params) return reply
    const body = parseInput(RespondBodySchema, request.body, reply)
    if (!body) return reply
    const command = body.kind === 'dismiss'
      ? {
          type: 'thread.user-input.dismiss' as const,
          commandId: randomUUID(),
          threadId: params.threadId,
          requestId: body.requestId,
        }
      : {
          type: 'runtime-request.respond' as const,
          commandId: randomUUID(),
          threadId: params.threadId,
          requestId: body.requestId,
          ...(body.decision ? { decision: body.decision } : {}),
          ...(body.feedback !== undefined ? { feedback: body.feedback } : {}),
          ...(body.answers !== undefined ? { answers: body.answers } : {}),
        }
    const result = await local(
      actor, params.id,
      { kind: 'dispatch', command },
    )
    if (!result.ok) return sendApiError(reply, result.status, result.code.toUpperCase(), result.error)
    return createApiResponse({ responded: true })
  })

  app.post('/api/v1/executors/:id/t3-sessions/:threadId/inspect', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ThreadParamsSchema, request.params, reply)
    if (!params) return reply
    const body = parseInput(z.object({ kind: z.enum(['diff', 'workspace']) }).strict(), request.body, reply)
    if (!body) return reply
    const result = await local(actor, params.id, {
      kind: body.kind, threadId: params.threadId,
    })
    if (!result.ok) return sendApiError(reply, result.status, result.code.toUpperCase(), result.error)
    return createApiResponse({ result: result.data })
  })
}

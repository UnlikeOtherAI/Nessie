import { createHash, randomUUID } from 'node:crypto'
import { createMcpSecretResolver, devT3Connection, linkedThreadLog } from '@nessie/mcp-manage'
import {
  callT3LocalBridge, readT3LocalBridgeStatus, readT3SessionLists, refreshT3OrganizeList,
} from '@nessie/executor-manage'
import type { AuthorizedActionContext, T3LocalBridgeOperation } from '@nessie/schemas'
import { recordAgentSteeringNotice } from './dev-session-steering-notice.js'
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
  type T3SessionDeps,
} from './dev-t3-local-session.js'
import { canReadTicket, withT3OrganizeAccess } from './dev-thread-organize.js'

/**
 * Reading and steering one T3 session on a person's own computer. The session page's routes and the tools a
 * connected app calls both come here, so neither can do anything the other cannot.
 */

export type T3SessionFailure = { ok: false; status: number; code: string; error: string }
export type T3SessionResult<T> = { ok: true; data: T } | T3SessionFailure
export type T3SessionTarget = { executorId: string; threadId: string }

export const t3SessionFailure = (status: number, code: string, error: string): T3SessionFailure =>
  ({ ok: false, status, code, error })
const done = <T>(data: T) => ({ ok: true as const, data })
const notFound = () => t3SessionFailure(404, 'NOT_FOUND', 'Session was not found on this computer.')
const bridgeFailure = (result: { status: number; code: string; error: string }) =>
  t3SessionFailure(result.status, result.code.toUpperCase(), result.error)

const local = <T>(deps: T3SessionDeps, actor: AuthorizedActionContext, executorId: string,
  operation: T3LocalBridgeOperation) =>
  callT3LocalBridge<T>(deps.prisma, deps.encryptionKeyRing, actor, executorId,
    (tx, link) => canReadTicket(deps, actor, link, tx), operation)

/** `heldCatalogue` is the key of the model catalogue the reader holds: empty asks for it, absent leaves it out. */
export async function readT3Session(deps: T3SessionDeps, actor: AuthorizedActionContext,
  { executorId, threadId }: T3SessionTarget, heldCatalogue?: string) {
  const [lists, initialBridgeStatus, authorized] = await Promise.all([
    readT3SessionLists(deps.prisma, deps.encryptionKeyRing, actor, executorId),
    readT3LocalBridgeStatus(deps.prisma, actor, executorId),
    resolveAuthorizedT3Link(deps, actor, executorId, threadId),
  ])
  let bridgeStatus = initialBridgeStatus
  const first = lists[0]
  if (first?.enabled && first.available && !first.snapshot) {
    const refreshed = await refreshT3OrganizeList(deps.prisma, deps.encryptionKeyRing, actor, first, threadId)
    if (refreshed) lists[0] = refreshed
    bridgeStatus = await readT3LocalBridgeStatus(deps.prisma, actor, executorId)
  }
  const [list] = await withT3OrganizeAccess(deps, actor, lists, threadId)
  if (!list) return t3SessionFailure(404, 'EXECUTOR_NOT_FOUND', 'Computer is unavailable.')
  const row = list.snapshot?.rows.find(candidate => candidate.id === threadId) ?? null
  if (!list.enabled) return notFound()
  if (!row && !authorized) {
    // Without the computer's list nothing says the session is gone, so a reader keeps what it saved.
    return list.snapshot ? notFound()
      : t3SessionFailure(503, 'COMPUTER_NOT_ANSWERING', 'This computer is not answering.')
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
    }>(deps, actor, executorId, { kind: 'bounded_snapshot', threadId, includeConfig: true })
    if (bridgeRes.ok && bridgeRes.data) {
      loadedViaBridge = true
      canControl = bridgeRes.canControl
      bridgeEnvironmentId = bridgeRes.data.environmentId ?? bridgeRes.environmentId
      liveProviders = Array.isArray(bridgeRes.data.providers) ? bridgeRes.data.providers : []
      const { catalog, catalogKey } = bridgeRes.data
      if (heldCatalogue !== undefined && catalog && catalogKey) {
        catalogue = { catalogKey, ...(heldCatalogue === catalogKey ? {} : { catalog }) }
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
      if ([401, 403, 404, 410].includes(bridgeRes.status) && !authorized) return notFound()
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
  return done({
    executorId: list.executorId,
    machineLabel: list.label,
    environmentId: bridgeEnvironmentId ?? list.snapshot?.environmentId ?? null,
    threadId,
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
}

export async function readT3SessionHistory(deps: T3SessionDeps, actor: AuthorizedActionContext,
  { executorId, threadId }: T3SessionTarget,
  query: { cursor: string; view?: 'conversation' | 'activity' | 'work'; throughEntryId?: string }) {
  const result = await local<Record<string, unknown>>(deps, actor, executorId, {
    kind: 'history_page',
    threadId,
    cursor: query.cursor,
    ...(query.view ? { view: query.view } : {}),
    ...(query.throughEntryId ? { throughEntryId: query.throughEntryId } : {}),
  })
  if (!result.ok) return bridgeFailure(result)
  const page = asRecord(result.data)
  const items = Array.isArray(page?.items) ? page.items as unknown[] : []
  return done({
    snapshotSequence: typeof page?.snapshotSequence === 'number' ? page.snapshotSequence : null,
    items,
    messages: projectFlatMessages(items),
    nextCursor: typeof page?.nextCursor === 'string' ? page.nextCursor : null,
    hasMoreHistory: page?.hasMoreHistory === true,
  })
}

export async function readT3SessionItem(deps: T3SessionDeps, actor: AuthorizedActionContext,
  { executorId, threadId }: T3SessionTarget, itemId: string) {
  const result = await local<{ item?: unknown }>(deps, actor, executorId, { kind: 'turn_item', threadId, itemId })
  return result.ok ? done({ item: result.data?.item ?? null }) : bridgeFailure(result)
}

/**
 * T3 Code drops a command whose id it has seen. Programs reuse short ids such as "1", so what is asked is part of
 * the key: only the same request is a repeat, and a new one is never lost behind an old id.
 */
export const repeatKey = (...parts: readonly string[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 40)

export type T3ModelOptions = { id: string; value: string | boolean }[]
export type T3SessionMessage = {
  message: string
  provider?: string
  model?: string
  options?: T3ModelOptions
  runtimeMode?: 'approval-required' | 'auto-accept-edits' | 'auto' | 'full-access'
  steer?: boolean
  mode?: 'auto' | 'steer' | 'queue' | 'start'
  targetRunId?: string
  clientActionId?: string
}

export async function sendT3SessionMessage(deps: T3SessionDeps, actor: AuthorizedActionContext,
  { executorId, threadId }: T3SessionTarget, body: T3SessionMessage) {
  const lists = await readT3SessionLists(deps.prisma, deps.encryptionKeyRing, actor, executorId)
  const [bridgeStatus, authorized] = await Promise.all([
    readT3LocalBridgeStatus(deps.prisma, actor, executorId),
    resolveAuthorizedT3Link(deps, actor, executorId, threadId),
  ])
  const list = lists[0]
  if (!list) return t3SessionFailure(404, 'EXECUTOR_NOT_FOUND', 'Computer is unavailable.')
  if (!list.enabled) return t3SessionFailure(404, 'NOT_FOUND', 'This session is unavailable.')
  if (!list.available) {
    return t3SessionFailure(409, 'COMPUTER_PAUSED', 'This computer is paused or unavailable for work.')
  }

  const row = list.snapshot?.rows.find(candidate => candidate.id === threadId)
  if (bridgeStatus.ready && row) {
    let targetRunId = body.targetRunId ?? null
    if (!targetRunId && body.mode !== 'start' && body.mode !== 'queue'
      && (body.steer || body.mode === 'steer' || row.running)) {
      const current = await activeRun(deps, actor, { executorId, threadId })
      if (!current.ok) return current
      targetRunId = current.data
    }
    if (body.mode === 'steer' && !targetRunId) {
      return t3SessionFailure(409, 'NO_ACTIVE_RUN', 'This run has ended. Refresh the session and try again.')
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
      const mode = await local(deps, actor, executorId, { kind: 'dispatch', command: {
        type: 'thread.runtime-mode.set', commandId: `${commandId}-mode`, threadId, runtimeMode: body.runtimeMode,
      } })
      if (!mode.ok) return bridgeFailure(mode)
    }
    const dispatchRes = await local(deps, actor, executorId, {
      kind: 'dispatch',
      command: {
        type: 'message.dispatch',
        commandId,
        createdBy: 'user',
        creationSource: 'web',
        threadId,
        messageId: commandId,
        text: body.message,
        attachments: [],
        deliveryIntent: dispatchMode.type === 'steer_active' ? 'steer' : 'auto',
        ...(modelSelection ? { modelSelection } : {}),
        dispatchMode,
      },
    })
    if (!dispatchRes.ok) return bridgeFailure(dispatchRes)
    let notifiedAgents = 0
    if (authorized?.link) {
      const notice = await recordAgentSteeringNotice(deps.prisma, {
        organizationId: actor.tenant.organizationId,
        teamId: actor.tenant.teamId,
        executorId: list.executorId,
        sessionId: threadId,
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
    return done({ delivered: true, notifiedAgents, steeredAt: new Date().toISOString() })
  }

  // The linked transport has no queue or run-targeted dispatch. Never turn a
  // local follow-up into an immediate message when the bridge goes away.
  if (body.mode === 'queue' || body.mode === 'steer' || body.steer || body.targetRunId
    || !authorized?.link.threadId || !authorized.env?.instanceId) {
    return t3SessionFailure(503, 'BRIDGE_UNAVAILABLE',
      'Update or start Nessie Computer on this machine to interact with this local T3 session.')
  }
  if (authorized.link.fencedAt || await deps.prisma.devTicketWriter.count({ where: { id: authorized.link.id } })) {
    return t3SessionFailure(409, 'SESSION_READ_ONLY', 'Use the ticket to continue this session.')
  }
  return done(await sendViaAuthorizedT3Link(deps, actor, authorized, list.executorId, threadId, body))
}

/** A model of the same account is the session's from the moment it is picked, as in T3. */
export async function setT3SessionModel(deps: T3SessionDeps, actor: AuthorizedActionContext,
  { executorId, threadId }: T3SessionTarget,
  { provider: instanceId, ...selection }: { provider: string; model: string; options?: T3ModelOptions }) {
  const result = await local(deps, actor, executorId, { kind: 'dispatch', command: {
    type: 'thread.model-selection.set', commandId: randomUUID(), threadId,
    modelSelection: { instanceId, ...selection },
  } })
  return result.ok ? done({ saved: true }) : bridgeFailure(result)
}

/** Stars belong to T3 on that computer, so every T3 app shows the same ones. */
export async function setT3SessionFavorites(deps: T3SessionDeps, actor: AuthorizedActionContext,
  { executorId, threadId }: T3SessionTarget,
  changes: { provider: string; model: string; favorite: boolean }[]) {
  const result = await local(deps, actor, executorId, { kind: 'favorites', threadId, changes })
  return result.ok ? done({ saved: true }) : bridgeFailure(result)
}

/** The run a message or a stop applies to, or null when nothing is running. */
export async function activeRun(deps: T3SessionDeps, actor: AuthorizedActionContext,
  { executorId, threadId }: T3SessionTarget): Promise<T3SessionResult<string | null>> {
  const result = await local<{ snapshot?: Record<string, unknown> }>(deps, actor, executorId,
    { kind: 'bounded_snapshot', threadId, includeConfig: false })
  return result.ok
    ? done(activeRunIdFromProjection(asRecord(asRecord(result.data?.snapshot)?.projection)))
    : bridgeFailure(result)
}

export async function interruptT3Session(deps: T3SessionDeps, actor: AuthorizedActionContext,
  { executorId, threadId }: T3SessionTarget, body: { runId?: string; force?: boolean; reason?: string }) {
  const result = body.force || !body.runId
    ? await local(deps, actor, executorId, { kind: 'force_stop', threadId })
    : await local(deps, actor, executorId, {
        kind: 'dispatch',
        command: {
          type: 'run.interrupt', commandId: randomUUID(), threadId, runId: body.runId,
          ...(body.reason ? { reason: body.reason } : {}),
        },
      })
  return result.ok ? done({ interrupted: true }) : bridgeFailure(result)
}

export type T3SessionResponse = { kind: 'dismiss'; requestId: string } | {
  kind: 'respond'
  requestId: string
  decision?: 'accept' | 'acceptForSession' | 'acceptAlways' | 'decline' | 'cancel'
  feedback?: string
  answers?: Record<string, string | string[]>
}

export async function respondToT3Session(deps: T3SessionDeps, actor: AuthorizedActionContext,
  { executorId, threadId }: T3SessionTarget, body: T3SessionResponse) {
  const shared = { commandId: randomUUID(), threadId, requestId: body.requestId }
  const command = body.kind === 'dismiss'
    ? { type: 'thread.user-input.dismiss' as const, ...shared }
    : {
        type: 'runtime-request.respond' as const,
        ...shared,
        ...(body.decision ? { decision: body.decision } : {}),
        ...(body.feedback !== undefined ? { feedback: body.feedback } : {}),
        ...(body.answers !== undefined ? { answers: body.answers } : {}),
      }
  const result = await local(deps, actor, executorId, { kind: 'dispatch', command })
  return result.ok ? done({ responded: true }) : bridgeFailure(result)
}

export async function inspectT3Session(deps: T3SessionDeps, actor: AuthorizedActionContext,
  { executorId, threadId }: T3SessionTarget, kind: 'diff' | 'workspace') {
  const result = await local(deps, actor, executorId, { kind, threadId })
  return result.ok ? done({ result: result.data }) : bridgeFailure(result)
}

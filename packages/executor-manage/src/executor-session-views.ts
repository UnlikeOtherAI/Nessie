import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput, HumanAuthorityAdmission } from '@nessie/runtime'
import {
  EXECUTOR_CODING_SESSION_OPEN_STATUSES, ExecutorSessionScreenSchema,
  ExecutorSessionConversationSchema,
  canonicalExecutorJson, executorCodingSessionResultScope,
  EXECUTOR_TRANSCRIPT_VERSION, type ExecutorCodingSessionStatus,
  type AuthorizedActionContext, type ExecutorSessionViewExchange,
} from '@nessie/schemas'

import { decryptExecutorCommandJson, encryptExecutorCommandJson } from './executor-command-codec.js'
import { authorizeExecutorDaemonControlCall } from './executor-daemon.js'
import { reconcileReportedTicketStarts } from './local-ticket-start-report.js'
import { observeCodingCloseInventory } from './executor-coding-close-inventory.js'
import { requireHostSession, sessionPending, sessionSummary, type HostSessionId } from './executor-session-access.js'

import { prepareSessionActions, exchangeSessionActions } from './executor-session-actions.js'
import { captureSessionViewLease, prepareSessionViewLeases, consumeSessionViewLease } from './executor-session-view-authority.js'
import { writeExecutorSessionAlerts } from './executor-session-alerts.js'
import { appendExecutorSessionTranscripts, requireTranscriptViewer } from './executor-session-transcripts.js'
import {
  diffExecutorSessions, snapshotExecutorSessions, type ExecutorSessionTransition,
} from './executor-session-changes.js'

const VIEW_TTL_MS = 30_000
const NOT_WAITING = { pendingKind: null, pendingCount: null, pendingAnswerable: null, pendingSince: null }

export const readExecutorSessionView = async (
  prisma: PrismaClient, encryptionSecret: EncryptionKeyRingInput, actor: AuthorizedActionContext,
  input: HostSessionId, now = new Date(),
) => {
  const { row, canShare, canInteract } = await prisma.$transaction(async tx => {
    const current = await requireHostSession(tx, actor, input)
    if (current.row.transcriptPublishedAt) await requireTranscriptViewer(tx, actor)
    else await captureSessionViewLease(tx, actor, input, new Date(now.getTime() + VIEW_TTL_MS))
    return current
  })
  const fresh = row.capturedAt && row.capturedAt.getTime() > now.getTime() - VIEW_TTL_MS
  return {
    online: row.executor.status === 'online' && Boolean(row.executor.lastSeenAt
      && now.getTime() - row.executor.lastSeenAt.getTime() < 60_000),
    session: sessionSummary(row), canShare, executorLabel: row.executor.label,
    canInteract,
    ...(row.transcriptPublishedAt ? { transcriptVersion: EXECUTOR_TRANSCRIPT_VERSION } : {}),
    conversation: (fresh || row.transcriptPublishedAt) && row.conversationCiphertext
      ? ExecutorSessionConversationSchema.parse(
        decryptExecutorCommandJson(encryptionSecret, row.conversationCiphertext))
      : null,
    screen: fresh && row.screenCiphertext
      ? ExecutorSessionScreenSchema.parse(decryptExecutorCommandJson(encryptionSecret, row.screenCiphertext))
      : null,
  }
}

/**
 * Signed outbound relay: persistent metadata, short-lived encrypted screens and viewer demand.
 *
 * A session whose status or pending summary this report moved is handed to
 * `onSessionChanges` after the transaction commits, for the realtime push
 * (docs/executor-protocol/live-sessions.md → "Intake"); its owner's alerts are
 * written inside the transaction. A failed push never fails the report.
 */
export const exchangeExecutorSessionViews = async (
  prisma: PrismaClient, encryptionSecret: EncryptionKeyRingInput, input: ExecutorSessionViewExchange,
  now = new Date(), admission?: HumanAuthorityAdmission,
  options: { transcriptV2?: boolean; onSessionChanges?: (changes: ExecutorSessionTransition[]) => Promise<void> } = {},
) => {
  const { signature, ...payload } = input
  const control = { ...input, signature, payload, type: 'session_view' as const }
  // Authenticate before any external membership preparation; recheck the connection after it.
  await authorizeExecutorDaemonControlCall(prisma, control, async () => undefined, now)
  const actions = input.conversationVersion === 1
    ? await prepareSessionActions(prisma, input.executorId, admission, now) : []
  const viewers = await prepareSessionViewLeases(prisma, input.executorId, admission)
  let changes: ExecutorSessionTransition[] = []
  const offers = await authorizeExecutorDaemonControlCall(prisma, control, async (tx) => {
    // Compare first indexing with command creation on one authority's clock, never the daemon's clock.
    const [clock] = await tx.$queryRaw<{ at: Date }[]>`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS at`
    if (!clock) throw new Error('Executor session observation clock unavailable')
    // Older paged scanners inferred a managed close from an incomplete state file.
    // A current scanner validates each row even when another directory makes the page partial.
    const sessions = input.sessions?.filter(row => !input.inventory
      || input.inventory.verifiedScanComplete !== undefined
      || row.origin === 'external' || row.status !== 'closed')
    const reportedIds = (sessions ?? []).map((session) => session.sessionId)
    const { scanStartedAt, observedAt: inventoryAt } = input.inventory ?? {}
    if (sessions) await reconcileReportedTicketStarts(tx, encryptionSecret, input.executorId, sessions,
      { observedAt: inventoryAt ?? input.observedAt,
        ...(scanStartedAt && inventoryAt && Date.parse(scanStartedAt) <= Date.parse(inventoryAt)
          && Date.parse(inventoryAt) <= Date.parse(input.observedAt) ? { scanStartedAt } : {}) })
    await observeCodingCloseInventory(tx, input)
    const before = await snapshotExecutorSessions(tx, input.executorId, reportedIds)
    for (const session of sessions ?? []) {
      const { sessionId, ownerKey, title, root, agent, status } = session
      const inventory = input.inventory ? { inventoryId: input.inventory.id,
        inventoryObservedAt: new Date(input.inventory.observedAt) } : {}
      const metadata = { title, root, agent, status, reportedAt: new Date(session.updatedAt),
        ...(session.turn === undefined ? {} : { turn: session.turn }),
        ...(session.totalCostUsd === undefined ? {} : { totalCostUsd: session.totalCostUsd }),
        ...(session.lastTurnEndedAt === undefined ? {} : { lastTurnEndedAt: session.lastTurnEndedAt
          ? new Date(session.lastTurnEndedAt) : null }),
        // Absent means waiting on nobody: a daemon that knows the field omits it then, and one that
        // does not never set it.
        pendingKind: session.pending?.kind ?? null, pendingCount: session.pending?.count ?? null,
        pendingAnswerable: session.pending?.answerable ?? null,
        pendingSince: session.pending ? new Date(session.pending.since) : null,
      }
      // A UUID's owner is immutable; an unrelated report cannot redirect an existing share.
      await tx.executorHostSession.createMany({
        data: [{ executorId: input.executorId, sessionId, ownerKey, ...metadata, ...inventory,
          firstObservedAt: clock.at,
          requestedUntil: new Date(0) }],
        skipDuplicates: true,
      })
      await tx.executorHostSession.updateMany({
        where: { executorId: input.executorId, sessionId, ownerKey, reportedAt: { lte: metadata.reportedAt },
          OR: [{ inventoryObservedAt: null }, { inventoryObservedAt: {
            lte: new Date(input.inventory?.observedAt ?? input.observedAt),
          } }] },
        data: metadata,
      })
      // The ID appeared in this inventory even if its owner conflicts. Only the matching owner updates metadata above.
      if (input.inventory) await tx.executorHostSession.updateMany({
        where: { executorId: input.executorId, sessionId, OR: [
          { inventoryObservedAt: null }, { inventoryObservedAt: { lte: new Date(input.inventory.observedAt) } },
        ] }, data: inventory,
      })
    }
    // Only the final page of a successfully enumerated snapshot can retire rows by omission.
    if (input.sessions && input.inventory?.complete && input.inventory.verifiedScanComplete === true) {
      await tx.executorHostSession.updateMany({
        where: {
          executorId: input.executorId, status: { in: [...EXECUTOR_CODING_SESSION_OPEN_STATUSES] },
          AND: [
            { OR: [{ inventoryId: null }, { inventoryId: { not: input.inventory.id } }] },
            { OR: [{ inventoryObservedAt: null },
              { inventoryObservedAt: { lte: new Date(input.inventory.observedAt) } }] },
          ],
          // A report that arrives late never ends a session a newer one already named.
          reportedAt: { lte: new Date(input.observedAt) },
        },
        data: { status: 'closed', ...NOT_WAITING },
      })
    }
    await tx.executorHostSession.updateMany({
      where: { executorId: input.executorId, transcriptPublishedAt: null, requestedUntil: { lte: now },
        OR: [{ screenCiphertext: { not: null } }, { conversationCiphertext: { not: null } }] },
      data: { screenCiphertext: null, conversationCiphertext: null, capturedAt: null },
    })
    const transcript = await appendExecutorSessionTranscripts(tx, encryptionSecret, input.executorId,
      options.transcriptV2 ? input.transcripts ?? [] : [], new Date(input.observedAt), clock.at)
    const requests = []
    for (const viewer of viewers) {
      const request = await consumeSessionViewLease(tx, viewer)
      if (request) requests.push(request)
    }
    for (const frame of input.frames) {
      const request = requests.find(row => row.sessionId === frame.sessionId && row.ownerKey === frame.ownerKey)
      if (!request || (request.codingSessionAuthority
        ? !frame.codingSessionAuthority
          || canonicalExecutorJson(executorCodingSessionResultScope(request.codingSessionAuthority))
          !== canonicalExecutorJson(executorCodingSessionResultScope(frame.codingSessionAuthority))
        : frame.codingSessionAuthority !== undefined)) continue
      await tx.executorHostSession.updateMany({
        where: {
          executorId: input.executorId, sessionId: frame.sessionId, ownerKey: frame.ownerKey,
          requestedUntil: { gt: now },
          OR: [{ capturedAt: null }, { capturedAt: { lt: new Date(input.observedAt) } }],
        },
        data: {
          capturedAt: new Date(input.observedAt),
          ...(frame.conversation === undefined ? {} : { conversationCiphertext: frame.conversation
            ? encryptExecutorCommandJson(encryptionSecret, frame.conversation) : null }),
          screenCiphertext: frame.screen ? encryptExecutorCommandJson(encryptionSecret, frame.screen) : null,
        },
      })
    }
    const actionOffers = await exchangeSessionActions(tx, input.executorId, encryptionSecret,
      actions, input.receipts ?? [], now)
    const diff = await diffExecutorSessions(tx, input.executorId, before, reportedIds)
    await writeExecutorSessionAlerts(tx, input.executorId, diff.moved, now)
    changes = diff.changed
    for (const [sessionId, { row, cursor, summaryChanged }] of transcript.changes) {
      const change = changes.find(entry => entry.sessionId === sessionId)
      if (change) change.transcriptCursor = cursor
      else changes.push({ executorId: row.executorId, sessionId, ownerKey: row.ownerKey, before: null,
        status: row.status as ExecutorCodingSessionStatus, pending: sessionPending(row), turn: row.turn,
        lastTurnEndedAt: row.lastTurnEndedAt, updatedAt: row.reportedAt.toISOString(),
        transcriptCursor: cursor, ...(summaryChanged ? {} : { transcriptOnly: true }) })
    }
    const transcriptOffers = options.transcriptV2
      ? { transcriptVersion: EXECUTOR_TRANSCRIPT_VERSION, transcriptAcks: transcript.acks } : {}
    return { requests, ...transcriptOffers, ...(input.conversationVersion === 1 ? { actions: actionOffers } : {}) }
  }, now)
  if (changes.length && options.onSessionChanges) {
    await options.onSessionChanges(changes).catch((error: unknown) => {
      console.error('[executor] session change push failed:', error instanceof Error ? error.message : String(error))
    })
  }
  return offers
}


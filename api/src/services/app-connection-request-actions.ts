import { settleAppConnectionRequest } from './app-connection-continuation.js'
import type { PrismaClient } from '@prisma/client'
import {
  APP_CONNECT_ERROR_CODES,
  AppConnectError,
  catalogOpenForOrganizationWhere,
  connectApp,
  reconnectAppConnection,
  storeCatalogWhere,
  type AppConnectContext,
} from '@nessie/mcp-manage'
import {
  BeginAppConnectionRequestResponseSchema,
  type BeginAppConnectionRequestResponse,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { getAppConnectionRequestPresenter, prepareAppConnectionPresenterRead } from './app-connection-request-presenter.js'

export const APP_CONNECTION_REQUEST_ACTION_ERROR_CODES = {
  NOT_READY: 'APP_CONNECTION_REQUEST_NOT_READY',
  NOT_FOUND: 'APP_CONNECTION_REQUEST_NOT_FOUND',
} as const

type AppConnectionRequestActionErrorCode =
  (typeof APP_CONNECTION_REQUEST_ACTION_ERROR_CODES)[
    keyof typeof APP_CONNECTION_REQUEST_ACTION_ERROR_CODES
  ]

export class AppConnectionRequestActionError extends Error {
  constructor(
    readonly code: AppConnectionRequestActionErrorCode,
    message: string,
  ) {
    super(message)
  }
}

const failureCodeFor = (error: unknown): string =>
  error instanceof AppConnectError ? error.code : APP_CONNECT_ERROR_CODES.CONNECTION_FAILED

/**
 * Claim and begin a connection proposed in the current user's PA chat.
 *
 * The compare-and-set happens before any third-party request: a second click
 * cannot select a competing app while the first OAuth attempt is in flight.
 * The subsequent handshake remains the same `connectApp` orchestration as the
 * Apps page, including its existing per-user credential and scope checks.
 */
export const beginAppConnectionRequest = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  requestId: string,
  catalogEntryId: string,
  context: AppConnectContext,
  runConnect: typeof connectApp = connectApp,
): Promise<BeginAppConnectionRequestResponse> => {
  const presenter = await getAppConnectionRequestPresenter(prisma, actorContext, requestId)
  if (!presenter) {
    throw new AppConnectionRequestActionError(
      APP_CONNECTION_REQUEST_ACTION_ERROR_CODES.NOT_FOUND,
      'App connection request not found',
    )
  }
  if (
    !['begin', 'reconnect'].includes(presenter.action)
    || Boolean(presenter.selectedCatalogEntryId && presenter.selectedCatalogEntryId !== catalogEntryId)
    || !presenter.candidates.some((candidate) => candidate.catalogEntryId === catalogEntryId)
  ) {
    throw new AppConnectionRequestActionError(
      APP_CONNECTION_REQUEST_ACTION_ERROR_CODES.NOT_READY,
      'This app connection request can no longer be started.',
    )
  }

  const presenterRead = await prepareAppConnectionPresenterRead(prisma, actorContext, requestId)
  const claimed = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`app-connect:${actorContext.actor.actorId}:${requestId}`}, 0)
      )
    `
    // Re-read inside the lock. A concurrent tab, expiry or early-access
    // change is never allowed to reuse a stale pre-click presenter.
    const current = await getAppConnectionRequestPresenter(
      tx as unknown as PrismaClient,
      actorContext,
      requestId,
      presenterRead,
    )
    if (
      !current
      || !['begin', 'reconnect'].includes(current.action)
      || Boolean(current.selectedCatalogEntryId && current.selectedCatalogEntryId !== catalogEntryId)
      || !current.candidates.some((candidate) => candidate.catalogEntryId === catalogEntryId)
    ) {
      return null
    }
    // The stored snapshot proves the person saw and selected this app; it is
    // not a continuing entitlement. Re-check current store visibility and the
    // catalogue's operational state immediately before the compare-and-set.
    const liveEntry = await tx.mcpCatalogEntry.findFirst({
      where: {
        AND: [
          storeCatalogWhere(actorContext),
          // Not locked for this organisation: no flag, and no lock of its own.
          ...(current.recovery ? [] : [catalogOpenForOrganizationWhere(actorContext.tenant.organizationId)]),
          {
            id: catalogEntryId,
            status: { not: 'deprecated' },
          },
        ],
      },
      select: { id: true },
    })
    if (!liveEntry) return null
    const updated = await tx.agentAppConnectionRequest.updateMany({
      where: {
        id: requestId,
        organizationId: actorContext.tenant.organizationId,
        requestedByUserId: actorContext.actor.actorId,
        ...(current.status === 'expired' ? { expiresAt: { lte: new Date() },
          status: { in: ['offered', 'connecting', 'needs_secret', 'needs_client', 'expired'] } }
          : current.action === 'begin' ? { selectedCatalogEntryId: null, status: 'offered' }
          : { status: { in: ['offered', 'failed', 'expired', 'cancelled', 'ready'] } }),
      },
      data: {
        expiresAt: new Date(Date.now() + 30 * 60_000),
        failureCode: null,
        selectedCatalogEntryId: catalogEntryId,
        status: 'connecting',
        connectAttemptRevision: { increment: 1 },
      },
    })
    if (updated.count !== 1) return null
    const attempt = await tx.agentAppConnectionRequest.findUniqueOrThrow({
      where: { id: requestId }, select: { connectAttemptRevision: true },
    })
    return attempt.connectAttemptRevision
  })
  if (claimed === null) {
    throw new AppConnectionRequestActionError(
      APP_CONNECTION_REQUEST_ACTION_ERROR_CODES.NOT_READY,
      'This app connection request is already being handled.',
    )
  }

  try {
    const boundContext: AppConnectContext = {
      ...context,
      oauth: { ...context.oauth, requestBinding: { requestId, attemptRevision: claimed } },
    }
    const saved = await prisma.agentAppConnectionRequest.findUniqueOrThrow({
      where: { id: requestId }, select: { mcpInstanceId: true },
    })
    const outcome = saved.mcpInstanceId
      ? await reconnectAppConnection(boundContext, saved.mcpInstanceId)
      : (await runConnect(boundContext, { identifier: catalogEntryId,
          scopeId: actorContext.actor.actorId, scopeType: 'user' })).outcome
    const status = outcome.status === 'connected'
      ? 'awaiting_grant'
      : outcome.status === 'needs_secret'
        ? 'needs_secret'
        : outcome.status === 'needs_client' ? 'needs_client' : 'connecting'
    await prisma.agentAppConnectionRequest.updateMany({
      where: {
        id: requestId,
        organizationId: actorContext.tenant.organizationId,
        requestedByUserId: actorContext.actor.actorId,
        selectedCatalogEntryId: catalogEntryId,
        connectAttemptRevision: claimed,
        status: 'connecting',
      },
      // The database constraint binds a populated instance id to its backend;
      // keep the durable request self-describing before the callback arrives.
      data: {
        connectionBackend: 'mcp',
        mcpInstanceId: outcome.connectionId,
        status,
      },
    })
    if (outcome.status === 'connected') await settleAppConnectionRequest(prisma, requestId, undefined, undefined, actorContext)
    return BeginAppConnectionRequestResponseSchema.parse(
      outcome.status === 'authorize'
        ? { authorizationUrl: outcome.authorizationUrl, status: outcome.status }
        : { status: outcome.status },
    )
  } catch (error) {
    await prisma.agentAppConnectionRequest.updateMany({
      where: {
        id: requestId,
        organizationId: actorContext.tenant.organizationId,
        requestedByUserId: actorContext.actor.actorId,
        selectedCatalogEntryId: catalogEntryId,
        connectAttemptRevision: claimed,
        status: 'connecting',
      },
      data: { failureCode: failureCodeFor(error), status: 'failed' },
    })
    throw error
  }
}

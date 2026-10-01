import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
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

import { getAppConnectionRequestPresenter } from './app-connection-request-presenter.js'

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
  const original = await freshTeamAuthority()
  const { scope } = original
  if (scope.authorityKind !== 'human_session' || scope.principalKind !== 'user'
    || scope.principalId !== actorContext.actor.actorId || scope.organizationId !== actorContext.tenant.organizationId
    || scope.teamId !== actorContext.tenant.teamId) throw new TeamScopeError()
  const presenter = await getAppConnectionRequestPresenter(prisma, actorContext, requestId)
  if (!presenter) {
    throw new AppConnectionRequestActionError(
      APP_CONNECTION_REQUEST_ACTION_ERROR_CODES.NOT_FOUND,
      'App connection request not found',
    )
  }
  if (
    !['begin', 'reconnect'].includes(presenter.action)
    || !presenter.candidates.some((candidate) => candidate.catalogEntryId === catalogEntryId)
  ) {
    throw new AppConnectionRequestActionError(
      APP_CONNECTION_REQUEST_ACTION_ERROR_CODES.NOT_READY,
      'This app connection request can no longer be started.',
    )
  }

  const claimed = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`app-connect:${actorContext.actor.actorId}:${requestId}`}, 0)
      )
    `
    await freshTeamAuthority()
    const current = await tx.agentAppConnectionRequest.findFirst({ where: {
      id: requestId, organizationId: scope.organizationId, teamId: scope.teamId,
      requestedByUserId: scope.principalId, candidateCatalogEntryIds: { has: catalogEntryId },
    }, select: { status: true, selectedCatalogEntryId: true, recoveryUseReceiptId: true } })
    if (!current || (presenter.action === 'begin'
      ? current.status !== 'offered' || current.selectedCatalogEntryId !== null
      : !['offered', 'failed', 'expired', 'ready'].includes(current.status))) return false
    if (Boolean(current.recoveryUseReceiptId) !== Boolean(presenter.recovery)) return false
    // The stored snapshot proves the person saw and selected this app; it is
    // not a continuing entitlement. Re-check current store visibility and the
    // catalogue's operational state immediately before the compare-and-set.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(
      ${`nessie:catalog-restriction:${scope.organizationId}:${catalogEntryId}`}, 0))`
    const open = await catalogOpenForOrganizationWhere(tx, scope.organizationId, [catalogEntryId])
    const liveEntry = await tx.mcpCatalogEntry.findFirst({
      where: {
        AND: [
          storeCatalogWhere(actorContext),
          // Not locked for this organisation: no flag, and no lock of its own.
          open,
          {
            id: catalogEntryId,
            status: { not: 'deprecated' },
          },
        ],
      },
      select: { id: true },
    })
    if (!liveEntry) return false
    await freshTeamAuthority()
    const updated = await tx.agentAppConnectionRequest.updateMany({
      where: {
        ...(presenter.recovery ? {} : { expiresAt: { gt: new Date() } }),
        id: requestId,
        organizationId: scope.organizationId,
        teamId: scope.teamId,
        requestedByUserId: actorContext.actor.actorId,
        ...(presenter.action === 'begin' ? { selectedCatalogEntryId: null, status: 'offered' }
          : { status: { in: ['offered', 'failed', 'expired', 'ready'] } }),
      },
      data: {
        scopeId: actorContext.actor.actorId,
        scopeType: 'user',
        selectedCatalogEntryId: catalogEntryId,
        status: 'connecting',
      },
    })
    await freshTeamAuthority()
    return updated.count === 1
  })
  if (!claimed) {
    throw new AppConnectionRequestActionError(
      APP_CONNECTION_REQUEST_ACTION_ERROR_CODES.NOT_READY,
      'This app connection request is already being handled.',
    )
  }

  try {
    await freshTeamAuthority()
    const recovery = presenter.recovery ? await prisma.agentAppConnectionRequest.findUnique({
      where: { id: requestId }, select: { mcpInstanceId: true, recoveryCredentialRef: true },
    }) : null
    const outcome = recovery?.recoveryCredentialRef && recovery.mcpInstanceId
      ? await reconnectAppConnection(context, recovery.mcpInstanceId)
      : (await runConnect(context, { identifier: catalogEntryId,
          scopeId: actorContext.actor.actorId, scopeType: 'user' })).outcome
    await freshTeamAuthority()
    const status = outcome.status === 'connected'
      ? 'awaiting_grant'
      : outcome.status === 'needs_secret'
        ? 'needs_secret'
        : 'connecting'
    await prisma.agentAppConnectionRequest.updateMany({
      where: {
        id: requestId,
        organizationId: actorContext.tenant.organizationId,
        teamId: scope.teamId,
        requestedByUserId: actorContext.actor.actorId,
        selectedCatalogEntryId: catalogEntryId,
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
    await freshTeamAuthority()
    return BeginAppConnectionRequestResponseSchema.parse(
      outcome.status === 'authorize'
        ? { authorizationUrl: outcome.authorizationUrl, status: outcome.status }
        : { status: outcome.status },
    )
  } catch (error) {
    await freshTeamAuthority()
    await prisma.agentAppConnectionRequest.updateMany({
      where: {
        id: requestId,
        organizationId: actorContext.tenant.organizationId,
        teamId: scope.teamId,
        requestedByUserId: actorContext.actor.actorId,
        selectedCatalogEntryId: catalogEntryId,
        status: 'connecting',
      },
      data: { failureCode: failureCodeFor(error), status: 'failed' },
    })
    throw error
  }
}

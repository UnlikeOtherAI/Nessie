import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { getAppConnectionRequestPresenter, prepareAppConnectionPresenterRead } from './app-connection-request-presenter.js'
import { AppConnectionRequestActionError, APP_CONNECTION_REQUEST_ACTION_ERROR_CODES } from './app-connection-request-actions.js'

/** Invalidates the callback revision; cancellation never deletes the installed connection. */
export const interruptAppConnectionRequest = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, requestId: string, action: 'cancel' | 'retry',
): Promise<void> => {
  const prepared = await prepareAppConnectionPresenterRead(prisma, actor, requestId)
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`app-connect:${actor.actor.actorId}:${requestId}`}, 0))`
    // Serialize with the callback's credential commit, not just other button presses.
    await tx.$queryRaw`SELECT id FROM agent_app_connection_requests WHERE id = ${requestId}::uuid FOR UPDATE`
    const card = await getAppConnectionRequestPresenter(tx as unknown as PrismaClient, actor, requestId, prepared)
    if (!card || ['ready', 'awaiting_grant', 'superseded'].includes(card.status)) {
      throw new AppConnectionRequestActionError(APP_CONNECTION_REQUEST_ACTION_ERROR_CODES.NOT_READY,
        'This connection request is no longer waiting for sign-in.')
    }
    await tx.agentAppConnectionRequest.update({ where: { id: requestId }, data: {
      status: action === 'cancel' ? 'cancelled' : 'offered',
      connectAttemptRevision: { increment: 1 }, failureCode: null,
      expiresAt: new Date(Date.now() + 30 * 60_000),
    } })
  })
}

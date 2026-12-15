import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { canActorEditProjectBoards } from './resource-authority.js'
import { BoardSourceAuthorityError, isPreparedBoardSourceAuthority,
  type PreparedBoardSourceAuthority } from './board-source-authority.js'

/** Actual caller and independent original connection grant meet only under this write lock. */
export const consumeBoardSourceMutation = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; projectId: string; connectionId: string; actorUserId: string;
    actorContext?: AuthorizedActionContext; authority?: PreparedBoardSourceAuthority },
): Promise<void> => {
  const organization = await tx.organization.findUniqueOrThrow({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization.externalOrgId) return
  const authority = input.authority
  if (!input.actorContext || input.actorContext.actor.actorType !== 'user'
    || input.actorContext.actor.actorId !== input.actorUserId
    || input.actorContext.tenant.organizationId !== input.organizationId
    || !isPreparedBoardSourceAuthority(authority) || authority.connection.id !== input.connectionId
    || authority.epoch.organizationId !== input.organizationId) throw new BoardSourceAuthorityError('denied')
  if ((await consumeActorHumanAuthority(tx, input.actorContext)).status !== 'allowed') {
    throw new BoardSourceAuthorityError('denied')
  }
  await authority.consume(tx)
  if (!await canActorEditProjectBoards(tx, input.actorContext, input.projectId)
    || !await canActorEditProjectBoards(tx, authority.actorContext, input.projectId)) {
    throw new BoardSourceAuthorityError('denied')
  }
}

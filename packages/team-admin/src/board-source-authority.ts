import { canActorEditProjectBoards } from './resource-authority.js'
import { projectOwningTeamId } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { consumeActorHumanAuthority, prepareActorHumanAuthority,
  type HumanAuthorityAdmission } from '@nessie/runtime'

const preparedEpoch = Symbol('board-source-prepared-epoch')
export type PreparedBoardSourceAuthority = Awaited<ReturnType<typeof prepareBoardSourceAuthority>>
export const isPreparedBoardSourceAuthority = (value: unknown): value is PreparedBoardSourceAuthority =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, preparedEpoch)
  && (value as { [preparedEpoch]: (candidate: unknown) => boolean })[preparedEpoch](value)

export type BoardSourceAuthorityDeps = { humanAuthority?: HumanAuthorityAdmission;
  expectedEpochId?: string; organizationId?: string; teamId?: string; projectId?: string }
export class BoardSourceAuthorityError extends Error {
  constructor(readonly reason: 'denied' | 'unavailable' | 'expired') { super('Board source needs reauthorization') }
}

/** Prepare only the epoch's original human. A reconnect or caller cannot supply replacement authority. */
export const prepareBoardSourceAuthority = async (
  prisma: PrismaClient, connectionId: string, deps: BoardSourceAuthorityDeps,
) => {
  const connection = await prisma.boardSourceConnection.findUnique({ where: { id: connectionId },
    include: { sources: { select: { organizationId: true, projectId: true } } } })
  if (!connection?.selectedTeamId || !connection.currentAuthorityEpochId || connection.status !== 'active'
    || deps.expectedEpochId && deps.expectedEpochId !== connection.currentAuthorityEpochId
    || deps.organizationId && deps.organizationId !== connection.organizationId
    || deps.teamId && deps.teamId !== connection.selectedTeamId) throw new BoardSourceAuthorityError('denied')
  for (const source of connection.sources) {
    if (source.organizationId !== connection.organizationId
      || await projectOwningTeamId(prisma, source.projectId) !== connection.selectedTeamId) {
      throw new BoardSourceAuthorityError('denied')
    }
  }
  const epoch = await prisma.boardSourceAuthorityEpoch.findUnique({ where: { id: connection.currentAuthorityEpochId } })
  const parsed = AuthorizedActionContextSchema.safeParse(epoch?.authorizerOrigin)
  if (!epoch || epoch.revokedAt || epoch.connectionId !== connection.id
    || epoch.organizationId !== connection.organizationId || epoch.teamId !== connection.selectedTeamId
    || epoch.ownerUserId !== connection.ownerUserId || !parsed.success
    || parsed.data.actor.actorType !== 'user' || parsed.data.actor.actorId !== epoch.ownerUserId
    || parsed.data.tenant.organizationId !== epoch.organizationId || parsed.data.tenant.teamId !== epoch.teamId
    || !deps.humanAuthority) throw new BoardSourceAuthorityError('denied')
  const prepared = await prepareActorHumanAuthority(deps.humanAuthority, parsed.data)
  if (!prepared.actorContext) throw new BoardSourceAuthorityError(
    prepared.decision.status === 'unavailable' ? 'unavailable' : 'denied')
  const actor = prepared.actorContext
  Object.freeze(connection.sources)
  Object.freeze(connection)
  Object.freeze(epoch)
  const result = Object.freeze({
    [preparedEpoch]: (candidate: unknown): boolean => candidate === result,
    actorContext: actor, humanAuthority: deps.humanAuthority,
    connection, epoch, recheckBy: prepared.decision.status === 'allowed' ? prepared.decision.recheckBy : null,
    /** Same transaction custody and pointer fence. No network while locked. */
    consume: async (tx: Prisma.TransactionClient) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT c.id FROM board_source_connections c JOIN board_source_authority_epochs e
          ON e.id = c.current_authority_epoch_id
        WHERE c.id = ${connection.id}::uuid AND c.organization_id = ${epoch.organizationId}::uuid
          AND c.selected_team_id = ${epoch.teamId}::uuid AND c.owner_user_id = ${epoch.ownerUserId}::uuid
          AND c.current_authority_epoch_id = ${epoch.id}::uuid AND c.status = 'active'
          AND e.revoked_at IS NULL FOR SHARE OF c, e`
      if (rows.length !== 1) throw new BoardSourceAuthorityError('denied')
      const decision = await consumeActorHumanAuthority(tx, actor)
      if (decision.status !== 'allowed') throw new BoardSourceAuthorityError(
        decision.status === 'unavailable' ? 'unavailable' : decision.status === 'expired' ? 'expired' : 'denied')
      const sources = await tx.boardSource.findMany({ where: { connectionId: connection.id },
        select: { projectId: true, organizationId: true } })
      for (const source of sources) {
        if (source.organizationId !== epoch.organizationId
          || await projectOwningTeamId(tx, source.projectId) !== epoch.teamId) {
          throw new BoardSourceAuthorityError('denied')
        }
      }
      if (deps.projectId && (await projectOwningTeamId(tx, deps.projectId) !== epoch.teamId
        || !await canActorEditProjectBoards(tx, actor, deps.projectId))) {
        throw new BoardSourceAuthorityError('denied')
      }
      return decision
    },
  })
  return result
}

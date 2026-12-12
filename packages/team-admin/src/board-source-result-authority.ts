import { canActorEditProjectBoards } from './resource-authority.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { ConnectionContext } from '@nessie/board-sources'
import { BoardSourceAuthorityError, isPreparedBoardSourceAuthority,
  type PreparedBoardSourceAuthority } from './board-source-authority.js'

const connectionAuthority = Symbol('board-source-result-authority')
export type BoardSourceResultAuthority = PreparedBoardSourceAuthority

type CarriedConnection = ConnectionContext & { readonly [connectionAuthority]?: BoardSourceResultAuthority }
export const attachBoardSourceResultAuthority = (
  context: ConnectionContext, authority: PreparedBoardSourceAuthority,
): ConnectionContext => Object.freeze({ ...context, [connectionAuthority]: authority })
export const boardSourceResultAuthorityFor = (context: ConnectionContext): BoardSourceResultAuthority | undefined =>
  (context as CarriedConnection)[connectionAuthority]

/** Provider result acceptance uses the same original epoch in the actual write transaction. */
export const consumeBoardSourceResultAuthority = async (
  tx: Prisma.TransactionClient | PrismaClient,
  source: { id: string; sourceAuthority?: BoardSourceResultAuthority },
): Promise<void> => {
  const row = await tx.boardSource.findUnique({ where: { id: source.id },
    select: { organizationId: true, connectionId: true, projectId: true,
      organization: { select: { externalOrgId: true } } } })
  if (!row) throw new BoardSourceAuthorityError('denied')
  const authority = source.sourceAuthority
  if (!authority && !row.organization.externalOrgId) return // Explicit local identity authority only.
  if (!isPreparedBoardSourceAuthority(authority) || authority.connection.id !== row.connectionId
    || authority.epoch.organizationId !== row.organizationId) throw new BoardSourceAuthorityError('denied')
  const consume = async (db: Prisma.TransactionClient) => {
    await authority.consume(db)
    await db.$queryRaw`SELECT id FROM board_sources WHERE id = ${source.id}::uuid FOR SHARE`
    const current = await db.boardSource.findUnique({ where: { id: source.id },
      select: { organizationId: true, connectionId: true, projectId: true, healthState: true } })
    if (!current || current.connectionId !== row.connectionId || current.organizationId !== row.organizationId
      || current.projectId !== row.projectId || current.healthState === 'paused') {
      throw new BoardSourceAuthorityError('denied')
    }
    if (!await canActorEditProjectBoards(db, authority.actorContext, row.projectId)) {
      throw new BoardSourceAuthorityError('denied')
    }
  }
  if ('$transaction' in tx) await (tx as PrismaClient).$transaction(consume)
  else await consume(tx as Prisma.TransactionClient)
}

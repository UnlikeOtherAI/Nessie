import type { Prisma, PrismaClient } from '@prisma/client'

/** Old attempts cannot replace a reconnect's health, cursor or webhook registration. */
export const mutateCurrentBoardSourceEpoch = async <T>(
  prisma: PrismaClient, sourceId: string, epochId: string | undefined,
  apply: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T | null> => prisma.$transaction(async tx => {
  const connections = await tx.$queryRaw<{ id: string }[]>`
    SELECT c.id FROM board_sources s JOIN board_source_connections c ON c.id = s.connection_id
    WHERE s.id = ${sourceId}::uuid AND c.current_authority_epoch_id IS NOT DISTINCT FROM ${epochId ?? null}::uuid
    FOR SHARE OF c`
  if (connections.length !== 1) return null
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM board_sources WHERE id = ${sourceId}::uuid
      AND connection_id = ${connections[0]!.id}::uuid AND health_state <> 'paused' FOR UPDATE`
  return rows.length === 1 ? apply(tx) : null
})

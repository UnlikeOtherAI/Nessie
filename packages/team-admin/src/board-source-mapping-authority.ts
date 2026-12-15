import type { Prisma } from '@prisma/client'
import { BoardSourceStateMappingsSchema, parseLinearBoardConfig } from '@nessie/schemas'

export const managedStateMappingChanged = (
  source: { linearBoardConfig: unknown; stateMapping: unknown }, requested: unknown,
): boolean => Boolean(parseLinearBoardConfig(source.linearBoardConfig))
  && JSON.stringify(BoardSourceStateMappingsSchema.parse(source.stateMapping))
    !== JSON.stringify(BoardSourceStateMappingsSchema.parse(requested))

/** Source refresh/configuration serializes against this lock; refuse before writing people or fields. */
export const lockSourceMappings = async (
  tx: Prisma.TransactionClient, sourceId: string, stateMapping: unknown,
): Promise<{ error: 'SOURCE_NOT_FOUND' | 'SOURCE_MANAGED_COLUMN_REQUIRED' } | null> => {
  await tx.$queryRaw`SELECT id FROM board_sources WHERE id = ${sourceId}::uuid FOR UPDATE`
  const source = await tx.boardSource.findUnique({ where: { id: sourceId } })
  if (!source) return { error: 'SOURCE_NOT_FOUND' }
  return managedStateMappingChanged(source, stateMapping) ? { error: 'SOURCE_MANAGED_COLUMN_REQUIRED' } : null
}

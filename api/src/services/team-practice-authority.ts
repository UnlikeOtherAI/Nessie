import { thoughtOfRecord, thoughtRecordId } from '@nessie/memory'
import type { RememberSource } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

/** Team scope also contains ordinary editable records. Only a practice's actual
 * thought (record id or supporting artifact) requires a new review for edits. */
export const hasTeamPractice = async (
  prisma: PrismaClient, organizationId: string, teamId: string, sources: RememberSource[], recordId?: string,
): Promise<boolean> => {
  const ids = sources.filter(source => source.scopeKey === `team:${teamId}` && source.kind === 'artifact')
    .flatMap(source => [source.id, source.rootId])
    .filter(id => id && thoughtOfRecord(thoughtRecordId(id)))
  const record = recordId && thoughtOfRecord(recordId)
  if (record) ids.push(record)
  return ids.length > 0 && !!await prisma.thought.findFirst({
    where: { id: { in: ids }, organizationId, teamId, metadata: { path: ['memory_origin'], equals: 'team_practice' } },
    select: { id: true },
  })
}

import { Prisma, type PrismaClient } from '@prisma/client'
import { agentReadSqlWhere } from '@nessie/db'
import { liveGrantFilter } from './disclosure-grant-live.js'
import type { DisclosureGrantAbsence, DisclosureReadSubject } from './disclosure-read-facts.js'

/** One absence check for a page of subjects. Presence grants nothing: canonical issuer checks
 * still run for live candidates. Audience and lineage are not narrowed, so absence cannot hide a grant.
 */
export const readDisclosureGrantAbsence = async (prisma: Pick<PrismaClient, '$queryRaw'>, organizationId: string,
  subjects: readonly DisclosureReadSubject[]): Promise<DisclosureGrantAbsence> => {
  const now = new Date()
  const message = agentReadSqlWhere('DisclosureGrant', 'g', { organizationId, ...liveGrantFilter(now),
    messageId: { in: subjects.flatMap(subject => subject.messageId ? [subject.messageId] : []) } })
  const standing = agentReadSqlWhere('ScopeDisclosureGrant', 'g', { organizationId, ...liveGrantFilter(now),
    AND: [{ OR: subjects.filter(subject => subject.agentId).map(subject => ({
      agentId: subject.agentId, destinationChannelId: subject.channelId,
    })) }] })
  const rows = await prisma.$queryRaw<Array<{ anyLiveGrant: boolean }>>(Prisma.sql`SELECT (
    EXISTS(SELECT 1 FROM disclosure_grants g WHERE ${message})
    OR EXISTS(SELECT 1 FROM scope_disclosure_grants g WHERE ${standing})) AS "anyLiveGrant"`)
  return { organizationId, subjects, anyLiveGrant: rows[0]!.anyLiveGrant }
}

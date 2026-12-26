import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import type { TicketMember } from './ticket-member.js'

const PULL_REQUESTS_SHOWN = 5

const seenAt = (at: Date | null): string => at ? `, seen ${at.toISOString().slice(0, 16)}Z` : ''

/**
 * The pull requests of a ticket's own work and the state the repository host last
 * reported, so an agent whose ticket waits for another's merge reads it here.
 */
export const ticketPullRequestLines = async (
  context: Pick<BuiltinToolRuntimeContext, 'prisma'>, member: Pick<TicketMember, 'organizationId'>, taskId: string,
): Promise<string[]> => {
  const select = { pullRequestUrl: true, lastPrState: true, prSeenAt: true } as const
  const scope = { organizationId: member.organizationId, taskId }
  const [works, units] = await Promise.all([
    context.prisma.agentTicketWork.findMany({ where: { ...scope, pullRequestUrl: { not: null } }, select }),
    context.prisma.workUnit.findMany({ where: { pullRequestUrl: { not: null }, writers: { some: scope } }, select }),
  ])
  const newestFirst = [...works, ...units]
    .sort((a, b) => (b.prSeenAt?.getTime() ?? 0) - (a.prSeenAt?.getTime() ?? 0))
  const latest = new Map<string, string>()
  for (const { pullRequestUrl, lastPrState, prSeenAt } of newestFirst) {
    if (!pullRequestUrl || latest.has(pullRequestUrl)) continue
    latest.set(pullRequestUrl, `- ${pullRequestUrl} | ${lastPrState?.toLowerCase() ?? 'state unknown'}${seenAt(prSeenAt)}`)
  }
  if (!latest.size) return ['Pull requests: none linked']
  const lines = [...latest.values()]
  return ['Pull requests:', ...lines.slice(0, PULL_REQUESTS_SHOWN),
    ...(lines.length > PULL_REQUESTS_SHOWN ? [`- and ${lines.length - PULL_REQUESTS_SHOWN} older`] : [])]
}

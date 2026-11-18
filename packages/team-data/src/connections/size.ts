import { TeamDataRefusalError } from '../errors.js'
import type { TeamDataConnections, TeamDbSession } from '../types.js'

/** The database's size is read at most this often, on a write, and kept on the placement row. */
export const SIZE_CHECK_INTERVAL_MS = 5 * 60_000

export type TeamDatabaseSize = { sizeBytes: number; maxBytes: number; overLimit: boolean }

export const checkTeamDatabaseSize = async (
  connections: Pick<TeamDataConnections, 'prisma' | 'settings'>,
  session: TeamDbSession,
  now: () => Date = () => new Date(),
): Promise<TeamDatabaseSize> => {
  const { placement } = session
  let sizeBytes = Number(placement.sizeBytes)
  const checkedAt = placement.sizeCheckedAt?.getTime()
  if (checkedAt === undefined || now().getTime() - checkedAt >= SIZE_CHECK_INTERVAL_MS) {
    const result = await session.client.query<{ size: string }>(
      'SELECT pg_database_size(current_database())::text AS size')
    sizeBytes = Number(result.rows[0]?.size ?? 0)
    await connections.prisma.teamDatabase.update({ where: { teamId: session.teamId },
      data: { sizeBytes: BigInt(sizeBytes), sizeCheckedAt: now() } })
  }
  const maxBytes = connections.settings.limits.maxBytes
  return { sizeBytes, maxBytes, overLimit: sizeBytes > maxBytes }
}

/** Refuse a write that would grow a database already over its size; deletes and restores do not call it. */
export const assertTeamDatabaseHasRoom = async (
  connections: Pick<TeamDataConnections, 'prisma' | 'settings'>,
  session: TeamDbSession,
  now?: () => Date,
): Promise<void> => {
  const size = await checkTeamDatabaseSize(connections, session, now)
  if (!size.overLimit) return
  const gib = (size.maxBytes / 1024 ** 3).toLocaleString('en', { maximumFractionDigits: 1 })
  throw new TeamDataRefusalError({
    code: 'limit_bytes', path: '',
    message: `The team's database has reached its ${gib} GiB limit. Delete rows or tables to add more.`,
  })
}

import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { TEAM_DATABASE_ROLE_SECRET_PURPOSE } from '@nessie/team-data'

import { countsFor, packedReplacement, rotatePages,
  type AtRestSecretRotationResult } from './at-rest-secret-rotation-core.js'

/**
 * Re-seal every team database's role password under the active ring version.
 *
 * `TeamDatabase.roleSecret` is the only way into a team's database, so a root
 * retired before this ran would cut that team off from its data. The password
 * itself does not change, only its seal: Postgres is not touched, and a
 * connection opened before the rotation keeps working. The write compares the
 * ciphertext it read, so a database being created or adopted at the same
 * moment, which seals a fresh password, wins and is counted as a conflict.
 *
 * `teamIds` limits the pass to those teams, for maintenance of one team.
 */
export const rotateTeamDatabaseSecrets = async (
  prisma: Pick<PrismaClient, 'teamDatabase'>,
  encryption: EncryptionKeyRingInput,
  result: AtRestSecretRotationResult,
  options: { batchSize: number; teamIds?: readonly string[] },
): Promise<void> => {
  await rotatePages(
    'team_databases',
    async (after) => (await prisma.teamDatabase.findMany({
      where: {
        // A row whose database is still being created has no password yet.
        roleSecret: { not: '' },
        ...(after ? { id: { gt: after } } : {}),
        ...(options.teamIds ? { teamId: { in: [...options.teamIds] } } : {}),
      },
      orderBy: { id: 'asc' },
      select: { id: true, roleSecret: true },
      take: options.batchSize,
    })).map((row) => ({ id: row.id, row })),
    async (row) => {
      const roleSecret = packedReplacement(encryption, TEAM_DATABASE_ROLE_SECRET_PURPOSE, row.roleSecret)
      const update = await prisma.teamDatabase.updateMany({
        where: { id: row.id, roleSecret: row.roleSecret },
        data: { roleSecret },
      })
      return update.count === 1
    },
    countsFor(result, 'team_databases'),
  )
}

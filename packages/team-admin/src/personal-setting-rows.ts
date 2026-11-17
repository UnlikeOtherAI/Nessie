import type { Prisma, PrismaClient } from '@prisma/client'

export type SettingReader = Pick<PrismaClient, 'scopedSetting'> | Prisma.TransactionClient

/**
 * The person-scope rows of one key for these people in one organisation, the
 * newest per person. Organisation and team rows are never read: a
 * personal-only setting (`isPersonalOnlySettingKey`) is the person's alone, so
 * even a row written around the writers' guard cannot speak for them. A
 * person with no row is absent; a cleared row is present with `null`.
 */
export const readPersonalSettingRows = async (
  db: SettingReader,
  input: { organizationId: string; key: string; userIds: readonly string[] },
): Promise<Map<string, Prisma.JsonValue | null>> => {
  const userIds = [...new Set(input.userIds)]
  const rows = userIds.length === 0 ? [] : await db.scopedSetting.findMany({
    where: {
      organizationId: input.organizationId,
      key: input.key,
      scope: 'user',
      userId: { in: userIds },
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: { userId: true, value: true },
  })
  const stored = new Map<string, Prisma.JsonValue | null>()
  for (const row of rows) {
    if (row.userId && !stored.has(row.userId)) stored.set(row.userId, row.value)
  }
  return stored
}

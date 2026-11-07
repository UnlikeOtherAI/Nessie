import type { PrismaClient } from '@prisma/client'

/** Merge against the locked current row, preserving concurrent device/team choices. */
export const patchUserPreferences = async (
  prisma: PrismaClient, userId: string, patch: Record<string, unknown>, remove: string[] = [],
) => {
  const values: Record<string, unknown> = {}
  const removed = [...remove]
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) removed.push(key)
    else if (value !== undefined) values[key] = value
  }
  await prisma.$executeRaw`
    UPDATE "users" SET "preferences" = (COALESCE("preferences", '{}'::jsonb) - ${removed}::text[])
      || ${JSON.stringify(values)}::jsonb, "updated_at" = NOW() WHERE "id" = ${userId}::uuid
  `
  return prisma.user.findUniqueOrThrow({ where: { id: userId } })
}

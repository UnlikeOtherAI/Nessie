import type { Prisma } from '@prisma/client'
import { UiLanguageSchema, type UiLanguage } from '@nessie/schemas'

/**
 * The language of a notice the platform writes to one person without a model:
 * a local user's chosen product language, otherwise British English. A UOA
 * user's locale is never copied into a server-side profile, so it is not read
 * here (the push locale policy, docs/standards/user-alerts.md).
 */
export const personNoticeLanguage = async (
  tx: Pick<Prisma.TransactionClient, 'user'>, userId: string,
): Promise<UiLanguage> => {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { uoaSub: true, preferences: true } })
  const preferences = user && !user.uoaSub && user.preferences && typeof user.preferences === 'object'
    && !Array.isArray(user.preferences) ? user.preferences as Record<string, unknown> : null
  const language = preferences ? UiLanguageSchema.safeParse(preferences['language']) : null
  return language?.success ? language.data : 'en-GB'
}

import type { PrismaClient } from '@prisma/client'
import { UiLanguageSchema, UserPreferencesSchema, type UiLanguage } from '@nessie/schemas'

/** The language a person reads Nessie in, from their own preferences; en-GB when they chose none. */
export const personUiLanguage = async (
  prisma: Pick<PrismaClient, 'user'>,
  userId: string,
): Promise<UiLanguage> => {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { preferences: true, uoaSub: true } })
  if (user?.uoaSub) return 'en-GB'
  return UiLanguageSchema.safeParse(UserPreferencesSchema.safeParse(user?.preferences).data?.language).data ?? 'en-GB'
}

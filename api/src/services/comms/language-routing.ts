import type { PrismaClient } from '@prisma/client'
import { UserPreferencesSchema } from '@nessie/schemas'

const languageMatches = (left: string, right: string): boolean => {
  const a = left.toLowerCase()
  const b = right.toLowerCase()
  return a === b || a.split('-')[0] === b.split('-')[0]
}

/**
 * Apply a client's explicit handling policy to an already-authorized assignee
 * list. Shared-language-only clients exclude non-speakers. When translation is
 * permitted and available, speakers stay first but every authorized responder
 * remains selectable.
 */
export const routeCommsRespondersByLanguage = async <T extends { id: string }>(
  prisma: PrismaClient,
  input: {
    identityIds: string[]
    teamId: string
    users: T[]
  },
): Promise<T[]> => {
  if (input.users.length === 0 || input.identityIds.length === 0) return input.users
  const identities = await prisma.commsContactIdentity.findMany({
    where: { id: { in: [...new Set(input.identityIds)] } },
    select: { contactId: true },
  })
  const contactIds = [...new Set(identities.map(({ contactId }) => contactId))]
  if (contactIds.length !== 1) return input.users
  const [client, policy, operators] = await Promise.all([
    prisma.commsContactLanguagePolicy.findUnique({ where: { contactId: contactIds[0] } }),
    prisma.commsTranslationPolicy.findUnique({ where: { teamId: input.teamId } }),
    prisma.user.findMany({
      where: { id: { in: input.users.map(({ id }) => id) } },
      select: { id: true, preferences: true },
    }),
  ])
  if (!client || client.languages.length === 0) return input.users
  const spoken = new Map(operators.map((operator) => {
    const parsed = UserPreferencesSchema.safeParse(operator.preferences)
    return [operator.id, parsed.success ? parsed.data.clientsSpokenLanguages ?? [] : []]
  }))
  const sharesLanguage = (user: T) => (spoken.get(user.id) ?? []).some(
    (operatorLanguage) => client.languages.some(
      (clientLanguage) => languageMatches(operatorLanguage, clientLanguage),
    ),
  )
  const translationAvailable = Boolean(policy?.enabled && policy.provider && policy.model)
  if (client.handling === 'shared_language_required' || !translationAvailable) {
    return input.users.filter(sharesLanguage)
  }
  return [...input.users].sort((left, right) =>
    Number(sharesLanguage(right)) - Number(sharesLanguage(left)))
}

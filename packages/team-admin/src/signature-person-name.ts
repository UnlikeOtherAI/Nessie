import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import type { LivePersonDisplayResolver } from './live-person-display.js'

/** A person's current name in an organisation whose profiles UOA owns, or null when it cannot be read. */
export type SignaturePersonName = (userId: string) => Promise<string | null>

/**
 * The name `{FULL_NAME}` shows for a UOA-bound organisation: the live name the
 * rest of the app shows, read with the acting person's own session in the team
 * they have selected. The name is cosmetic, so a directory that cannot answer
 * leaves the line out and never stops the email. The stored profile is a stale
 * mirror and is not a second choice.
 */
export const signaturePersonName = (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  displays: LivePersonDisplayResolver | undefined,
): SignaturePersonName => async (userId) => {
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  if (!displays || !teamId) return null
  try {
    const [person] = await displays.resolve(prisma, { organizationId: actor.tenant.organizationId, teamId,
      userIds: [userId], identity: actor.actionContext.uoaIdentity })
    return person?.displayName?.trim() || null
  } catch {
    return null
  }
}

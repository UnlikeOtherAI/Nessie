import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import type { LivePersonDisplayResolver } from './live-person-display.js'

/**
 * A person's current name in an organisation whose profiles UOA owns, or null when it cannot be read. Everything
 * that signs an email takes one as a required argument, so a send path cannot lose the name by leaving it out.
 */
export type SignaturePersonName = (userId: string) => Promise<string | null>

/**
 * The name `{FULL_NAME}` shows for a UOA-bound organisation: the live name the
 * rest of the app shows, read with the acting person's own session in the team
 * they have selected. The name is cosmetic, so a directory that cannot answer
 * leaves the line out and never stops the email. It is logged, because the
 * sender is not told. The stored profile is a stale mirror and is not a second
 * choice. A local organisation signs with its own profiles and never asks.
 */
export const signaturePersonName = (
  prisma: PrismaClient,
  /** Absent for a send with no person's session. */
  actor: AuthorizedActionContext | undefined,
  displays: LivePersonDisplayResolver | undefined,
): SignaturePersonName => async (userId) => {
  const teamId = actor?.tenant.teamId ?? actor?.actionContext.teamId
  if (!actor || !displays || !teamId) {
    console.warn('[email-signature] the name line was left out: no session, team or people directory to read it with')
    return null
  }
  try {
    const [person] = await displays.resolve(prisma, { organizationId: actor.tenant.organizationId, teamId,
      userIds: [userId], identity: actor.actionContext.uoaIdentity })
    return person?.displayName?.trim() || null
  } catch (error) {
    console.warn('[email-signature] the name line was left out: the current name could not be read', error)
    return null
  }
}

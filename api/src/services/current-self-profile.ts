import type { User } from '@prisma/client'
import type { MeUser } from '@nessie/schemas'
import {
  readUoaSelfProfile, UoaRosterIdentityError, UoaRosterRejectedError,
  type UoaSelfProfile,
} from '@nessie/team-admin'
import type { SessionTokenClaims } from '../auth/session.js'

type ProfileFields = Pick<MeUser, 'email' | 'displayName' | 'avatarUrl' | 'avatarAttachmentId' | 'pronouns'>
type ProfileUser = Pick<User, 'email' | 'displayName' | 'uoaSub' | 'avatarUrl' | 'avatarAttachmentId' | 'pronouns'>
export type SelfProfileReader = typeof readUoaSelfProfile

export class CurrentSelfProfileError extends Error {
  constructor(public readonly statusCode: 403 | 503) {
    super(statusCode === 403
      ? 'Sign in with UnlikeOtherAI to read your current profile.'
      : 'UnlikeOtherAI could not read your current profile. Please retry.')
    this.name = 'CurrentSelfProfileError'
  }
}

/** Canonical self fields stay transient; product preferences and references stay local. */
export const loadCurrentSelfProfile = async (
  user: ProfileUser,
  claims: Pick<SessionTokenClaims, 'providerType' | 'uoaIdentity'>,
  externalOrgId: string | null | undefined,
  readProfile: SelfProfileReader = readUoaSelfProfile,
): Promise<ProfileFields> => {
  if (!externalOrgId && claims.providerType !== 'uoa' && !user.uoaSub) {
    return { email: user.email, displayName: user.displayName,
      avatarUrl: user.avatarUrl ?? undefined, avatarAttachmentId: user.avatarAttachmentId ?? undefined,
      pronouns: user.pronouns ?? undefined }
  }
  const identity = claims.uoaIdentity
  if (!identity || identity.subject !== user.uoaSub
    || externalOrgId && identity.organizationId !== externalOrgId) {
    throw new CurrentSelfProfileError(403)
  }
  let profile: UoaSelfProfile
  try {
    profile = await readProfile(identity)
  } catch (error) {
    const refused = error instanceof UoaRosterIdentityError
      || error instanceof UoaRosterRejectedError && [401, 403, 404].includes(error.statusCode)
    throw new CurrentSelfProfileError(refused ? 403 : 503)
  }
  if (profile.id !== identity.subject) throw new CurrentSelfProfileError(503)
  return { email: profile.email, displayName: profile.name,
    pronouns: profile.pronouns_display ?? undefined }
}

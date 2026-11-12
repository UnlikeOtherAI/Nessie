import type { ThoughtAudienceType, ThoughtVisibility } from '@nessie/schemas'
import type { CaptureThoughtInput } from './capture.js'

const AUDIENCE_TYPE_BY_VISIBILITY: Record<ThoughtVisibility, ThoughtAudienceType> = {
  private: 'user',
  channel: 'channel',
  team: 'team',
  project: 'project',
  organization: 'organization',
}

export const VISIBILITY_BY_AUDIENCE_TYPE: Record<ThoughtAudienceType, ThoughtVisibility> = {
  user: 'private',
  channel: 'channel',
  team: 'team',
  project: 'project',
  organization: 'organization',
}


const resolveCanonicalAudienceId = (
  explicitAudienceId: string | undefined,
  canonicalAudienceId: string | undefined,
  label: string,
): string => {
  if (canonicalAudienceId && explicitAudienceId && canonicalAudienceId !== explicitAudienceId) {
    throw new Error(`${label} memory received conflicting audience identifiers`)
  }

  const audienceId = canonicalAudienceId ?? explicitAudienceId
  if (!audienceId) {
    throw new Error(`${label} memory requires a concrete audience ID`)
  }

  return audienceId
}

export const resolveAudience = (
  input: CaptureThoughtInput,
): { audienceId: string; audienceType: ThoughtAudienceType; userId: string | null } => {
  const audienceType = input.audienceType
    ?? AUDIENCE_TYPE_BY_VISIBILITY[input.visibility ?? 'private']

  switch (audienceType) {
    case 'user': {
      const userId = resolveCanonicalAudienceId(
        input.audienceId,
        input.userId ?? (input.ownerType === 'user' ? input.ownerId : undefined),
        'User-scoped',
      )

      return {
        audienceType,
        audienceId: userId,
        userId,
      }
    }
    case 'channel': {
      const audienceId = resolveCanonicalAudienceId(
        input.audienceId,
        input.channelId,
        'Channel-scoped',
      )

      return { audienceType, audienceId, userId: null }
    }
    case 'team': {
      const audienceId = resolveCanonicalAudienceId(
        input.audienceId,
        input.teamId,
        'Team-scoped',
      )

      return { audienceType, audienceId, userId: null }
    }
    case 'project': {
      const audienceId = resolveCanonicalAudienceId(
        input.audienceId,
        input.projectId,
        'Project-scoped',
      )

      return { audienceType, audienceId, userId: null }
    }
    case 'organization':
      return {
        audienceType,
        audienceId: resolveCanonicalAudienceId(
          input.audienceId,
          input.organizationId,
          'Organization-scoped',
        ),
        userId: null,
      }
  }
}


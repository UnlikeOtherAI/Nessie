import { resolveIdentityDisplayName, type ExternalAuthIdentity, type ExternalAuthTeam } from './identity-display.js'

/** Token DTO parsing carries no authority; only the confidential issuer exchange authenticates it. */
export const readUoaTokenString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

const stringArray = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return []
  }
  return value
    .map(readUoaTokenString)
    .filter((item): item is string => Boolean(item))
}

const stringRecord = (value: unknown): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }

  const entries = Object.entries(value)
    .map(([key, item]) => [readUoaTokenString(key), readUoaTokenString(item)] as const)
    .filter((entry): entry is readonly [string, string] => Boolean(entry[0]) && Boolean(entry[1]))
  return Object.fromEntries(entries)
}

export const decodeUoaAccessTokenClaims = (token: string): Record<string, unknown> => {
  const segment = token.split('.')[1]
  if (!segment) {
    throw new Error('[uoa] access token is not a JWT')
  }
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as Record<string, unknown>
}

const parseUoaTeam = (claims: Record<string, unknown>): ExternalAuthTeam | undefined => {
  const orgClaim = claims.org
  const activeClaim = claims.active
  const org = orgClaim && typeof orgClaim === 'object' && !Array.isArray(orgClaim)
    ? orgClaim as Record<string, unknown>
    : undefined
  const active = activeClaim && typeof activeClaim === 'object' && !Array.isArray(activeClaim)
    ? activeClaim as Record<string, unknown>
    : undefined

  const team: ExternalAuthTeam = {
    teamIds: stringArray(org?.teams),
    teamRoles: stringRecord(org?.team_roles),
  }
  const activeOrgId = readUoaTokenString(active?.orgId)
  const activeTeamId = readUoaTokenString(active?.teamId)
  const orgId = readUoaTokenString(org?.org_id)
  const orgRole = readUoaTokenString(org?.org_role)

  if (activeOrgId) team.activeOrgId = activeOrgId
  if (activeTeamId) team.activeTeamId = activeTeamId
  if (orgId) team.orgId = orgId
  if (orgRole) team.orgRole = orgRole

  if (
    !team.activeOrgId &&
    !team.activeTeamId &&
    !team.orgId &&
    !team.orgRole &&
    team.teamIds.length === 0 &&
    Object.keys(team.teamRoles).length === 0
  ) {
    return undefined
  }
  return team
}

export const resolveUoaIdentityFromAccessToken = (accessToken: string): ExternalAuthIdentity => {
  const claims = decodeUoaAccessTokenClaims(accessToken)
  const email = readUoaTokenString(claims.email)?.toLowerCase() ?? ''
  if (!email) {
    throw new Error('[uoa] access token did not carry an email claim')
  }
  const name = readUoaTokenString(claims.name)
  const preferredUsername = readUoaTokenString(claims.preferred_username)

  const identity: ExternalAuthIdentity = {
    displayName: resolveIdentityDisplayName(email, [name, preferredUsername]),
    email,
  }
  const tokenVersion = claims.tv
  if (tokenVersion !== undefined) {
    if (typeof tokenVersion !== 'number' || !Number.isSafeInteger(tokenVersion) || tokenVersion < 0) {
      throw new Error('[uoa] access token carried an invalid tv claim')
    }
    identity.uoaTokenVersion = tokenVersion
  }
  const externalSubject = readUoaTokenString(claims.sub)
  const team = parseUoaTeam(claims)
  if (externalSubject) identity.externalSubject = externalSubject
  if (team) identity.team = team
  return identity
}

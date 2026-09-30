import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { TeamScopeError } from '@nessie/db'

import { currentTeamAuthority, freshTeamAuthority } from './team-authority-context.js'
import { TeamAdmissionError } from './team-admission.js'
import { readCurrentTeamDirectory } from './team-directory.js'
import type { UoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { UoaOrgRequestUnavailableError, type UoaOrgRequestDeps } from './uoa-org-request.js'

export type UoaLiveEntitlementsPrisma = Pick<PrismaClient,
  'organization' | 'organizationMember' | 'productAccountLink' | 'team'>

/** Product reach is always the exact admitted team, including for org owners. */
export type LiveEntitlements =
  | { kind: 'local'; organizationId: string; teamId: string; userId: string; organizationRole: string | null }
  | {
    kind: 'uoa'; organizationId: string; teamId: string; userId: string
    organizationRole: string | null
    teamIds: readonly string[]
    teamRoles: Readonly<Record<string, string>>
  }
  | { kind: 'denied' }

export type LiveEntitlementDecision =
  | { status: 'allowed'; entitlements: Exclude<LiveEntitlements, { kind: 'denied' }> }
  | { status: 'denied' }
  | { status: 'unavailable' }

export type ResolveLiveEntitlementsInput = {
  /** Retired: a mutable stored account link never supplies background authority. */
  allowStoredIdentity?: boolean
  organizationId: string
  uoaIdentity?: UoaSessionIdentity
  userId: string
}

export type ResolveLiveEntitlementsDeps = UoaOrgRequestDeps & {
  settings?: UoaDelegatedIdentitySettings | null
  uoaConfigured?: boolean
}

export const isUoaDeploymentConfigured = (env: NodeJS.ProcessEnv = process.env): boolean =>
  Boolean(env.UOA_DOMAIN?.trim() || env.UOA_CONFIG_URL?.trim())

const resolve = async (
  input: ResolveLiveEntitlementsInput,
  deps: ResolveLiveEntitlementsDeps,
): Promise<LiveEntitlements | { kind: 'unavailable' }> => {
  if (!currentTeamAuthority()) return { kind: 'denied' }
  try {
    const authority = await freshTeamAuthority()
    const scope = authority.scope
    if (scope.organizationId !== input.organizationId) return { kind: 'denied' }
    const ownSubject = scope.principalKind === 'user' && scope.principalId === input.userId
    const identity = authority.uoaIdentity
    if (ownSubject && input.uoaIdentity && (!identity
      || input.uoaIdentity.organizationId !== identity.organizationId || input.uoaIdentity.teamId !== identity.teamId
      || input.uoaIdentity.subject !== identity.subject || input.uoaIdentity.tokenVersion !== identity.tokenVersion)) {
      return { kind: 'denied' }
    }
    // Recipient disclosure uses the live exact-team roster. It cannot borrow
    // the source subject's role or a saved ProductAccountLink selection.
    if (!ownSubject && !(await readCurrentTeamDirectory(deps)).some((member) => member.userId === input.userId)) {
      return { kind: 'denied' }
    }
    if (!identity) return { kind: 'local', organizationId: scope.organizationId, teamId: scope.teamId,
      userId: input.userId, organizationRole: ownSubject ? authority.organizationRole : null }
    return {
      kind: 'uoa', organizationId: scope.organizationId, teamId: scope.teamId, userId: input.userId,
      organizationRole: ownSubject ? authority.organizationRole : null,
      teamIds: [scope.teamId],
      teamRoles: ownSubject && authority.teamRole ? { [identity.teamId]: authority.teamRole } : {},
    }
  } catch (error) {
    if (error instanceof TeamAdmissionError) {
      return error.code === 'AUTHORITY_UNAVAILABLE' ? { kind: 'unavailable' } : { kind: 'denied' }
    }
    if (error instanceof TeamScopeError) return { kind: 'denied' }
    if (error instanceof UoaOrgRequestUnavailableError) return { kind: 'unavailable' }
    throw error
  }
}

export const resolveLiveEntitlements = async (
  _prisma: UoaLiveEntitlementsPrisma,
  input: ResolveLiveEntitlementsInput,
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<LiveEntitlements> => {
  const result = await resolve(input, deps)
  return result.kind === 'unavailable' ? { kind: 'denied' } : result
}

export const resolveLiveEntitlementDecision = async (
  _prisma: UoaLiveEntitlementsPrisma,
  input: ResolveLiveEntitlementsInput,
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<LiveEntitlementDecision> => {
  const result = await resolve(input, deps)
  if (result.kind === 'unavailable') return { status: 'unavailable' }
  if (result.kind === 'denied') return { status: 'denied' }
  return { status: 'allowed', entitlements: result }
}

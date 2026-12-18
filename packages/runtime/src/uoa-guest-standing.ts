import { isFullUoaRole, isUoaGuestRole } from '@nessie/schemas'

import {
  resolveLiveEntitlementDecision,
  type ResolveLiveEntitlementsDeps,
  type ResolveLiveEntitlementsInput,
  type UoaLiveEntitlementsPrisma,
} from './uoa-live-entitlements.js'

/**
 * A guest standing in one exact team, as UnlikeOtherAI reported it
 * (docs/plans/2026-12-17-project-guests). It is the person's whole reach in
 * the organisation: the projects of that team they were set up for, nothing else.
 */
export type UoaGuestStanding = {
  /** Changes whenever the standing is made again: the accepted invitation's id. */
  standingId: string
  /** The reference Nessie gave the invitation, or null when it came from elsewhere. */
  clientReference: string | null
}

/** A live guest standing translated to Nessie's own references. */
export type UoaGuestEntitlements = {
  kind: 'uoa-guest'
  organizationId: string
  organizationRole: string
  /** The local team the person is a guest in. */
  teamId: string
  externalTeamId: string
  standing: UoaGuestStanding
  userId: string
}

export type UoaGuestEntitlementDecision =
  | { status: 'allowed'; entitlements: UoaGuestEntitlements }
  | { status: 'denied' }
  | { status: 'unavailable' }

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null

/**
 * Reads the guest standing UOA's `/org/me` answer states for one exact team,
 * or null. Every fact must agree: the organisation, the team listed with the
 * role `guest` in that team, and its directory entry naming the accepted
 * invitation. An organisation owner or admin is never a guest, so UOA reports
 * their organisation role there instead.
 */
export const readUoaGuestStanding = (
  payload: unknown,
  externalOrgId: string,
  externalTeamId: string,
): { organizationRole: string; standing: UoaGuestStanding } | null => {
  const org = record(record(payload)?.org)
  if (!org || text(org.org_id) !== externalOrgId) return null
  const organizationRole = text(org.org_role)
  if (!organizationRole || !(isFullUoaRole(organizationRole) || isUoaGuestRole(organizationRole))) return null
  const teams = Array.isArray(org.teams) ? org.teams : []
  if (!teams.some((team) => text(team) === externalTeamId)) return null
  const teamRoles = record(org.team_roles)
  if (!teamRoles || !Object.hasOwn(teamRoles, externalTeamId) || !isUoaGuestRole(teamRoles[externalTeamId])) {
    return null
  }
  const directory = Array.isArray(org.team_directory) ? org.team_directory : []
  const entry = directory.map(record).find((item) => text(item?.teamId) === externalTeamId)
  if (!entry || !isUoaGuestRole(entry.role)) return null
  const entryOrg = text(entry.orgId)
  if (entryOrg && entryOrg !== externalOrgId) return null
  const invitation = record(entry.guestInvitation)
  const standingId = text(invitation?.inviteId)
  if (!standingId) return null
  return {
    organizationRole: organizationRole.toLowerCase(),
    standing: { standingId, clientReference: text(invitation?.clientReference) },
  }
}

export type ResolveGuestEntitlementsInput = Omit<ResolveLiveEntitlementsInput, 'uoaIdentity'> & {
  uoaIdentity: NonNullable<ResolveLiveEntitlementsInput['uoaIdentity']>
}

/**
 * One fresh guest decision for the team the session names. It shares the
 * member reader's identity, custody and outage rules (`resolveLiveEntitlementDecision`)
 * and only reads the answer differently, so a guest is never admitted on
 * anything a member would not be.
 */
export const resolveGuestEntitlementDecision = async (
  prisma: UoaLiveEntitlementsPrisma,
  input: ResolveGuestEntitlementsInput,
  deps: ResolveLiveEntitlementsDeps = {},
  observeOrgMe?: (payload: unknown) => void,
): Promise<UoaGuestEntitlementDecision> => {
  let payload: unknown
  let observed = false
  const live = await resolveLiveEntitlementDecision(prisma, input, deps, (answer) => {
    payload = answer
    observed = true
    observeOrgMe?.(answer)
  })
  if (live.status === 'unavailable') return live
  if (!observed) return { status: 'denied' }
  const identity = input.uoaIdentity
  const guest = readUoaGuestStanding(payload, identity.organizationId, identity.teamId)
  if (!guest) return { status: 'denied' }
  const team = await prisma.team.findFirst({
    where: {
      externalOrgId: identity.organizationId,
      externalTeamId: identity.teamId,
      project: { organizationId: input.organizationId },
      systemManaged: false,
    },
    select: { id: true },
  })
  if (!team) return { status: 'denied' }
  return {
    status: 'allowed',
    entitlements: {
      kind: 'uoa-guest',
      organizationId: input.organizationId,
      organizationRole: guest.organizationRole,
      teamId: team.id,
      externalTeamId: identity.teamId,
      standing: guest.standing,
      userId: input.userId,
    },
  }
}

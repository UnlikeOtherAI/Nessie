import type { PrismaClient } from '@prisma/client'
import { isFullUoaRole, isUoaGuestRole, splitUoaTeamsByRole, UOA_GUEST_ROLE, type UoaSessionIdentity } from '@nessie/schemas'

import {
  loadUoaDelegatedIdentitySettings,
  type UoaDelegatedIdentitySettings,
} from './uoa-delegated-identity.js'
import { readUoaGuestStanding } from './uoa-guest-standing.js'
import { readUoaOrgMe, type UoaOrgMeRequestScope } from './uoa-org-me.js'
import {
  isUoaAuthorizationUnavailableRejection,
  UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError,
  type UoaOrgRequestDeps,
} from './uoa-org-request.js'

export type UoaLiveEntitlementsPrisma = Pick<PrismaClient,
  'organization' | 'organizationMember' | 'user' | 'team'>

/** Stable local references derived from one fresh UOA `/org/me` response. */
export type LiveEntitlements =
  | { kind: 'local'; organizationId: string; userId: string }
  | {
    kind: 'uoa'
    organizationId: string
    organizationRole: string
    teamIds: readonly string[]
    teamRoles: Readonly<Record<string, string>>
    guestStandings?: Readonly<Record<string, string>>
    userId: string
  }
  | { kind: 'denied' }

/**
 * Local-device disclosure has a stricter failure contract than ordinary list
 * reads.  A UOA timeout is neither a revocation nor permission to proceed.
 */
export type LiveEntitlementDecision =
  | { status: 'allowed'; entitlements: Exclude<LiveEntitlements, { kind: 'denied' }> }
  | { status: 'denied' }
  | { status: 'unavailable' }

/**
 * Every UOA read requires its original captured identity. Stored product links
 * cannot reconstruct authority for unattended work.
 */
export type ResolveLiveEntitlementsPrefetched = {
  organization?: { externalOrgId: string | null } | null
  principal?: { uoaSub: string | null } | null
  localActiveMember?: boolean
}

export type ResolveLiveEntitlementsInput = {
  /** Transitional input only; never supplies identity. Removed with remaining callers. */
  allowStoredIdentity?: boolean
  organizationId: string
  uoaIdentity?: UoaSessionIdentity
  uoaReadScope?: UoaOrgMeRequestScope
  userId: string
  /** Same-request rows already read by the caller (e.g. request admission); never persisted across requests. */
  prefetched?: ResolveLiveEntitlementsPrefetched
}

export type ResolveLiveEntitlementsDeps = UoaOrgRequestDeps & {
  settings?: UoaDelegatedIdentitySettings | null
  uoaConfigured?: boolean
  /** Internal operation receipt; invalid/expired reads never fall back to HTTP under locks. */
  preparedUoaRead?: PreparedUoaEntitlementRead | null
}

/** Shared deployment-mode signal, independent of a complete signing key set. */
export const isUoaDeploymentConfigured = (
  env: NodeJS.ProcessEnv = process.env,
): boolean => Boolean(env.UOA_DOMAIN?.trim() || env.UOA_CONFIG_URL?.trim())

declare const preparedReadBrand: unique symbol
export type PreparedUoaEntitlementRead = { readonly [preparedReadBrand]: true }
type PreparedRecord = {
  organizationId: string; userId: string; identity: AssertionIdentity
  settings: string; binding: string; payload: unknown; issuedAt: number
  assuranceResolver: ResolveLiveEntitlementsDeps['assuranceResolver']
}
const preparedReads = new WeakMap<PreparedUoaEntitlementRead, PreparedRecord>()
export class PreparedUoaReadExpired extends Error {}

type AssertionIdentity = {
  organizationId: string
  subject: string
  teamId: string
  tokenVersion: number
  assuranceCredentialId?: string
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null

const stringList = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim())
    ? [...new Set(value.map((item) => item.trim()))]
    : null

const identityFromRequest = async (
  prisma: UoaLiveEntitlementsPrisma,
  input: ResolveLiveEntitlementsInput,
  externalOrgId: string,
): Promise<AssertionIdentity | null> => {
  const identity = input.uoaIdentity
  if (
    !identity
    || identity.organizationId !== externalOrgId
    || identity.tokenVersion === null
  ) return null

  const principal = input.prefetched?.principal !== undefined
    ? input.prefetched.principal
    : await prisma.user.findUnique({
        where: { id: input.userId }, select: { uoaSub: true },
      })
  if (principal?.uoaSub !== identity.subject) return null
  return {
    organizationId: identity.organizationId,
    subject: identity.subject,
    teamId: identity.teamId,
    tokenVersion: identity.tokenVersion,
    assuranceCredentialId: identity.assuranceCredentialId,
  }
}

/** Stable exact-team references present in the canonical UOA answer. */
const localTeamIds = async (
  prisma: UoaLiveEntitlementsPrisma,
  organizationId: string,
  externalOrgId: string,
  externalTeamIds: readonly string[],
): Promise<string[]> => {
  const teams = await prisma.team.findMany({
    where: {
      externalOrgId,
      project: { organizationId },
      externalTeamId: { in: [...externalTeamIds] },
    },
    select: { id: true },
  })
  return teams.map((team) => team.id)
}

/**
 * The teams UOA calls this person a guest of whose memberships Nessie set up
 * for that same standing (`ensureGuestSetup`). Inside one of them a guest is
 * an ordinary member of fewer projects (docs/standards/project-guests.md); a
 * standing nobody set up yet, or one whose access was ended here, admits nobody.
 */
const setUpGuestTeams = async (
  prisma: UoaLiveEntitlementsPrisma,
  input: Pick<ResolveLiveEntitlementsInput, 'organizationId' | 'userId'>,
  externalOrgId: string,
  externalTeamIds: readonly string[],
  payload: unknown,
): Promise<Array<{ id: string; externalTeamId: string; standingId: string }>> => {
  const teams = await Promise.all(externalTeamIds.map(async (externalTeamId) => {
    const guest = readUoaGuestStanding(payload, externalOrgId, externalTeamId)
    if (!guest) return []
    const { standingId } = guest.standing
    const team = await prisma.team.findFirst({
      where: {
        externalOrgId, externalTeamId, project: { organizationId: input.organizationId }, systemManaged: false,
        guestSetups: { some: { userId: input.userId, standingId } },
      },
      select: { id: true },
    })
    return team ? [{ id: team.id, externalTeamId, standingId }] : []
  }))
  return teams.flat()
}

/**
 * Reads one live UOA membership response and translates it to existing Nessie
 * team ids. It intentionally neither writes nor caches UOA roster data; only a
 * read already in flight for the same identity is shared (`readUoaOrgMe`).
 */
const resolveLiveEntitlementsInternal = async (
  prisma: UoaLiveEntitlementsPrisma,
  input: ResolveLiveEntitlementsInput,
  deps: ResolveLiveEntitlementsDeps = {},
  capture?: (read: PreparedRecord) => void,
): Promise<LiveEntitlements | { kind: 'unavailable' }> => {
  const organization = input.prefetched?.organization !== undefined
    ? input.prefetched.organization
    : await prisma.organization.findUnique({
        where: { id: input.organizationId },
        select: { externalOrgId: true },
      })
  if (!organization) return { kind: 'denied' }
  if (!organization.externalOrgId) {
    if (deps.preparedUoaRead) return { kind: 'denied' }
    const uoaConfigured = deps.uoaConfigured ?? isUoaDeploymentConfigured()
    if (uoaConfigured || input.uoaIdentity) return { kind: 'denied' }
    const [principal, hasMembership] = await Promise.all([
      input.prefetched?.principal !== undefined
        ? Promise.resolve(input.prefetched.principal)
        : prisma.user.findUnique({ where: { id: input.userId }, select: { uoaSub: true } }),
      input.prefetched?.localActiveMember !== undefined
        ? Promise.resolve(input.prefetched.localActiveMember)
        : prisma.organizationMember.findFirst({
            where: { deactivatedAt: null, organizationId: input.organizationId, userId: input.userId },
            select: { id: true },
          }).then(Boolean),
    ])
    if (!principal || principal.uoaSub !== null) return { kind: 'denied' }
    return hasMembership
      ? { kind: 'local', organizationId: input.organizationId, userId: input.userId }
      : { kind: 'denied' }
  }

  const identity = await identityFromRequest(prisma, input, organization.externalOrgId)
  const settings = deps.settings === undefined
    ? loadUoaDelegatedIdentitySettings()
    : deps.settings
  if (!identity || !settings) return { kind: 'denied' }

  try {
    // `identityFromRequest` just verified `principal.uoaSub === identity.subject`
    // against `prisma.user`, so the binding value is already known without a duplicate read.
    const binding = JSON.stringify({ uoaSub: identity.subject })
    const prepared = deps.preparedUoaRead ? preparedReads.get(deps.preparedUoaRead) : undefined
    if (('preparedUoaRead' in deps) && (!prepared
      || prepared.organizationId !== input.organizationId || prepared.userId !== input.userId
      || JSON.stringify(prepared.identity) !== JSON.stringify(identity)
      || prepared.settings !== JSON.stringify(settings) || prepared.binding !== binding
      || prepared.assuranceResolver !== (deps.assuranceResolver ?? settings.assuranceResolver))) return { kind: 'denied' }
    if (prepared && Date.now() - prepared.issuedAt > 1_000) throw new PreparedUoaReadExpired()
    const payload = prepared ? prepared.payload : await readUoaOrgMe(settings, identity, {
      fetchImpl: deps.fetchImpl, resolveHost: deps.resolveHost, assuranceResolver: deps.assuranceResolver,
    }, input.uoaReadScope)
    capture?.({ organizationId: input.organizationId, userId: input.userId, identity,
      settings: JSON.stringify(settings), binding, payload, issuedAt: Date.now(),
      assuranceResolver: deps.assuranceResolver ?? settings.assuranceResolver })
    const org = record(record(payload)?.org)
    const resolvedOrgId = text(org?.org_id)
    const organizationRole = text(org?.org_role)
    const externalTeamIds = stringList(org?.teams)
    const rawTeamRoles = record(org?.team_roles)
    const teamRoles = Object.fromEntries(Object.entries(rawTeamRoles ?? {}).flatMap(
      ([teamId, role]) => typeof role === 'string' ? [[teamId, role]] : [],
    ))
    // Membership is the role in each exact team: a guest of one team who is a
    // member of another has each team on its own terms. Any role this
    // deployment does not model counts for nothing, and somebody who is only a
    // guest of the organisation is a member of none of its teams.
    const organizationMember = isFullUoaRole(organizationRole)
    if (
      resolvedOrgId !== organization.externalOrgId
      || !organizationRole
      || !(organizationMember || isUoaGuestRole(organizationRole))
      || !externalTeamIds
    ) return { kind: 'denied' }
    const { memberTeamIds, memberTeamRoles, guestTeamIds } = splitUoaTeamsByRole(externalTeamIds, teamRoles)
    const guestTeams = guestTeamIds.length
      ? await setUpGuestTeams(prisma, input, organization.externalOrgId, guestTeamIds, payload) : []
    if (!organizationMember && guestTeams.length === 0) return { kind: 'denied' }
    return {
      kind: 'uoa',
      organizationId: input.organizationId,
      // Somebody UOA only calls a guest works here as an ordinary member.
      organizationRole: organizationMember && !guestTeams.some(team => team.externalTeamId === identity.teamId)
        ? organizationRole : 'member',
      teamRoles: {
        ...(organizationMember ? memberTeamRoles : {}),
        ...Object.fromEntries(guestTeams.map(team => [team.externalTeamId, UOA_GUEST_ROLE])),
      },
      ...(guestTeams.length > 0
        ? { guestStandings: Object.fromEntries(guestTeams.map(team => [team.externalTeamId, team.standingId])) }
        : {}),
      teamIds: [
        ...(organizationMember ? await localTeamIds(
          prisma, input.organizationId, organization.externalOrgId, memberTeamIds,
        ) : []),
        ...guestTeams.map(team => team.id),
      ],
      userId: input.userId,
    }
  } catch (error) {
    // A rate limit, a timeout or UOA failing to fetch our config proves nothing
    // about this person's access — request admission (`authorizeUoaRequest`)
    // already reads them as unavailable. Reading them as a denial here made a
    // burst of per-agent reads answer "agent not found" for agents the list
    // had just returned.
    if (error instanceof UoaOrgRequestRejectedError) {
      return isUoaAuthorizationUnavailableRejection(error) ? { kind: 'unavailable' } : { kind: 'denied' }
    }
    if (error instanceof UoaOrgRequestUnavailableError) return { kind: 'unavailable' }
    throw error
  }
}

/**
 * Existing readers retain their historic denial-shaped result so a transient
 * identity outage cannot accidentally widen a visibility predicate.  New
 * disclosure-capable integrations must call the tri-state boundary below.
 */
export const resolveLiveEntitlements = async (
  prisma: UoaLiveEntitlementsPrisma,
  input: ResolveLiveEntitlementsInput,
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<LiveEntitlements> => {
  const resolved = await resolveLiveEntitlementsInternal(prisma, input, deps)
  return resolved.kind === 'unavailable' ? { kind: 'denied' } : resolved
}

/**
 * A fresh UOA decision for any operation that would disclose prompt material
 * to a device.  Callers must dispatch only from `allowed`; `unavailable` is
 * rendered as Unknown and is never silently promoted from a cached allow.
 */
export const resolveLiveEntitlementDecision = async (
  prisma: UoaLiveEntitlementsPrisma,
  input: ResolveLiveEntitlementsInput,
  deps: ResolveLiveEntitlementsDeps = {},
  /** Handed the `/org/me` answer this decision was read from, when it had to ask UOA for one. */
  observeOrgMe?: (payload: unknown) => void,
): Promise<LiveEntitlementDecision> => {
  const resolved = await resolveLiveEntitlementsInternal(prisma, input, deps,
    observeOrgMe ? read => observeOrgMe(read.payload) : undefined)
  if (resolved.kind === 'unavailable') return { status: 'unavailable' }
  if (resolved.kind === 'denied') return { status: 'denied' }
  return { status: 'allowed', entitlements: resolved }
}

/** Prepare one fresh canonical read for immediate consumption after local locks.
 * The opaque receipt is not serializable, transferable, persisted, or a global result cache.
 * Local subject/epoch/binding and team references are resolved again on consumption. */
export const prepareUoaEntitlementRead = async (
  prisma: UoaLiveEntitlementsPrisma, input: ResolveLiveEntitlementsInput,
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<PreparedUoaEntitlementRead | null> => {
  if ('preparedUoaRead' in deps) throw new Error('PREPARED_UOA_READ_CANNOT_BE_RENEWED')
  let captured: PreparedRecord | undefined
  const result = await resolveLiveEntitlementsInternal(prisma, input, deps, read => { captured = read })
  if (result.kind === 'unavailable') throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
  if (result.kind === 'denied') throw new Error('UOA_AUTHORIZATION_DENIED')
  if (!captured) return null // Native installs still re-read their own current local membership.
  const receipt = Object.freeze(Object.create(null)) as PreparedUoaEntitlementRead
  preparedReads.set(receipt, captured)
  return receipt
}

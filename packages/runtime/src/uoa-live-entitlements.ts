import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'

import {
  loadUoaDelegatedIdentitySettings,
  type UoaDelegatedIdentitySettings,
} from './uoa-delegated-identity.js'
import { readUoaOrgMe, type UoaOrgMeRequestScope } from './uoa-org-me.js'
import {
  isUoaAuthorizationUnavailableRejection,
  UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError,
  type UoaOrgRequestDeps,
} from './uoa-org-request.js'

const NESSIE_PRODUCT_SLUG = 'nessie'

export type UoaLiveEntitlementsPrisma = Pick<PrismaClient,
  'organization' | 'organizationMember' | 'productAccountLink' | 'team'>

/** Stable local references derived from one fresh UOA `/org/me` response. */
export type LiveEntitlements =
  | { kind: 'local'; organizationId: string; userId: string }
  | {
    kind: 'uoa'
    organizationId: string
    organizationRole: string
    teamIds: readonly string[]
    teamRoles: Readonly<Record<string, string>>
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
 * Request identity is required at an interactive boundary. The stored-link arm
 * is deliberately opt-in for delivery/grant rechecks that have no request
 * session; its subject and epoch still have to survive `/org/me`.
 */
export type ResolveLiveEntitlementsInput = {
  allowStoredIdentity?: boolean
  organizationId: string
  uoaIdentity?: UoaSessionIdentity
  uoaReadScope?: UoaOrgMeRequestScope
  userId: string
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
}
const preparedReads = new WeakMap<PreparedUoaEntitlementRead, PreparedRecord>()
export class PreparedUoaReadExpired extends Error {}

type AssertionIdentity = {
  organizationId: string
  subject: string
  teamId: string
  tokenVersion: number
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

  const link = await prisma.productAccountLink.findUnique({
    where: { organizationId_userId_productSlug: {
      organizationId: input.organizationId,
      productSlug: NESSIE_PRODUCT_SLUG,
      userId: input.userId,
    } },
    select: { status: true, uoaSub: true, uoaTokenVersion: true },
  })
  if (
    link?.status !== 'linked'
    || link.uoaSub !== identity.subject
    || link.uoaTokenVersion !== identity.tokenVersion
  ) return null
  return {
    organizationId: identity.organizationId,
    subject: identity.subject,
    teamId: identity.teamId,
    tokenVersion: identity.tokenVersion,
  }
}

const identityFromStoredLink = async (
  prisma: UoaLiveEntitlementsPrisma,
  input: ResolveLiveEntitlementsInput,
  externalOrgId: string,
): Promise<AssertionIdentity | null> => {
  if (!input.allowStoredIdentity || input.uoaIdentity) return null
  const link = await prisma.productAccountLink.findUnique({
    where: { organizationId_userId_productSlug: {
      organizationId: input.organizationId,
      productSlug: NESSIE_PRODUCT_SLUG,
      userId: input.userId,
    } },
    select: {
      activeOrgId: true,
      activeTeamId: true,
      status: true,
      uoaSub: true,
      uoaTokenVersion: true,
    },
  })
  if (
    link?.status !== 'linked'
    || link.activeOrgId !== externalOrgId
    || !link.activeTeamId
    || !link.uoaSub
    || link.uoaTokenVersion === null
  ) return null
  return {
    organizationId: link.activeOrgId,
    subject: link.uoaSub,
    teamId: link.activeTeamId,
    tokenVersion: link.uoaTokenVersion,
  }
}

/**
 * The local teams a live `/org/me` answer places the person in: the teams UOA
 * lists, and — because an organisation-wide team admits everyone in the
 * organisation, and this answer has just proved that membership — every
 * organisation-wide team of the organisation (docs/standards/team-model.md).
 */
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
      OR: [
        ...(externalTeamIds.length > 0 ? [{ externalTeamId: { in: [...externalTeamIds] } }] : []),
        { organizationWide: true, systemManaged: false },
      ],
    },
    select: { id: true },
  })
  return teams.map((team) => team.id)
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
  const organization = await prisma.organization.findUnique({
    where: { id: input.organizationId },
    select: { externalOrgId: true },
  })
  if (!organization) return { kind: 'denied' }
  if (!organization.externalOrgId) {
    if (deps.preparedUoaRead) return { kind: 'denied' }
    const uoaConfigured = deps.uoaConfigured ?? isUoaDeploymentConfigured()
    if (uoaConfigured) return { kind: 'denied' }
    const membership = await prisma.organizationMember.findFirst({
      where: { deactivatedAt: null, organizationId: input.organizationId, userId: input.userId },
      select: { id: true },
    })
    return membership
      ? { kind: 'local', organizationId: input.organizationId, userId: input.userId }
      : { kind: 'denied' }
  }

  const identity = await identityFromRequest(prisma, input, organization.externalOrgId)
    ?? await identityFromStoredLink(prisma, input, organization.externalOrgId)
  const settings = deps.settings === undefined
    ? loadUoaDelegatedIdentitySettings()
    : deps.settings
  if (!identity || !settings) return { kind: 'denied' }

  try {
    const binding = capture || ('preparedUoaRead' in deps)
      ? JSON.stringify(await prisma.productAccountLink.findUnique({ where: {
      organizationId_userId_productSlug: { organizationId: input.organizationId,
        userId: input.userId, productSlug: NESSIE_PRODUCT_SLUG },
    }, select: { status: true, activeOrgId: true, activeTeamId: true, uoaSub: true, uoaTokenVersion: true } })) : ''
    const prepared = deps.preparedUoaRead ? preparedReads.get(deps.preparedUoaRead) : undefined
    if (('preparedUoaRead' in deps) && (!prepared
      || prepared.organizationId !== input.organizationId || prepared.userId !== input.userId
      || JSON.stringify(prepared.identity) !== JSON.stringify(identity)
      || prepared.settings !== JSON.stringify(settings) || prepared.binding !== binding)) return { kind: 'denied' }
    if (prepared && Date.now() - prepared.issuedAt > 1_000) throw new PreparedUoaReadExpired()
    const payload = prepared ? prepared.payload : await readUoaOrgMe(settings, identity, {
      fetchImpl: deps.fetchImpl, resolveHost: deps.resolveHost,
    }, input.uoaReadScope)
    capture?.({ organizationId: input.organizationId, userId: input.userId, identity,
      settings: JSON.stringify(settings), binding, payload, issuedAt: Date.now() })
    const org = record(record(payload)?.org)
    const resolvedOrgId = text(org?.org_id)
    const organizationRole = text(org?.org_role)
    const externalTeamIds = stringList(org?.teams)
    const rawTeamRoles = record(org?.team_roles)
    const teamRoles = Object.fromEntries(Object.entries(rawTeamRoles ?? {}).flatMap(
      ([teamId, role]) => typeof role === 'string' ? [[teamId, role]] : [],
    ))
    if (
      resolvedOrgId !== organization.externalOrgId
      || !organizationRole
      || !externalTeamIds
    ) return { kind: 'denied' }
    return {
      kind: 'uoa',
      organizationId: input.organizationId,
      organizationRole,
      teamRoles,
      teamIds: await localTeamIds(
        prisma,
        input.organizationId,
        organization.externalOrgId,
        externalTeamIds,
      ),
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
): Promise<LiveEntitlementDecision> => {
  const resolved = await resolveLiveEntitlementsInternal(prisma, input, deps)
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

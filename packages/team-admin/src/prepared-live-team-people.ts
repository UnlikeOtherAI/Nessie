import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { isUoaDeploymentConfigured, resolveStoredUoaSessionIdentity } from '@nessie/runtime'
import {
  listLiveTeamPeopleWithNames,
  type LiveTeamPeoplePrisma,
  type LiveTeamPersonWithName,
} from './live-team-people.js'
import type { UoaRosterDeps } from './uoa-org-roster.js'

declare const preparedPeopleBrand: unique symbol
export type PreparedLiveTeamPeopleRead = { readonly [preparedPeopleBrand]: true }

type PreparedPeopleRecord = {
  organizationId: string
  teamId: string
  userId: string
  identity: UoaSessionIdentity | undefined
  identityTransition: UoaIdentityTransition | undefined
  allowStoredIdentity: boolean
  sourceOrganizationExternalOrgId: string | null
  sourceProductLink: ProductLinkSnapshot | null
  targetProductLink: ProductLinkSnapshot | null
  organizationExternalOrgId: string | null
  externalOrgId: string | null
  externalTeamId: string | null
  principalSubjects: Map<string, string | null>
  people: LiveTeamPersonWithName[]
  issuedAt: number
}

const preparedPeople = new WeakMap<PreparedLiveTeamPeopleRead, PreparedPeopleRecord>()

export class PreparedLiveTeamPeopleError extends Error {
  constructor(readonly code: 'target_missing' | 'invalid' | 'expired' | 'binding_changed' | 'identity_changed') {
    super(`Prepared team roster ${code.replaceAll('_', ' ')}.`)
    this.name = 'PreparedLiveTeamPeopleError'
  }
}

type PreparedPeoplePrisma = LiveTeamPeoplePrisma & Pick<PrismaClient, 'organizationMember'>
type ProductLinkSnapshot = {
  status: string
  uoaSub: string | null
  uoaTokenVersion: number | null
}
export type PreparedLiveTeamPeopleInput = {
  /** Explicit opt-in for server-owned work without an admitted request tuple. */
  allowStoredIdentity?: boolean
  organizationId: string
  teamId: string
  userId: string
  uoaIdentity?: UoaSessionIdentity
  identityTransition?: UoaIdentityTransition
}

/** A refresh may rotate the captured epoch/team for the same UOA subject across its validated org switch. */
export type UoaIdentityTransition = {
  from: UoaSessionIdentity
  fromOrganizationId: string
  to: UoaSessionIdentity
}

/** Capture one exact-team roster for a mutation that must apply it after taking a database lock. */
export const prepareLiveTeamPeopleWithNames = async (
  prisma: PreparedPeoplePrisma,
  input: PreparedLiveTeamPeopleInput,
  deps: UoaRosterDeps = {},
): Promise<PreparedLiveTeamPeopleRead> => {
  const stableInput = snapshotInput(input)
  const team = await prisma.team.findFirst({
    where: { id: stableInput.teamId, project: { organizationId: stableInput.organizationId } },
    select: { externalOrgId: true, externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } },
  })
  if (!team) throw new PreparedLiveTeamPeopleError('target_missing')
  const isBound = Boolean(team.project.organization.externalOrgId || team.externalOrgId || team.externalTeamId)
  let rosterIdentity = stableInput.uoaIdentity
  if (stableInput.allowStoredIdentity) {
    if (!isBound || rosterIdentity || stableInput.identityTransition) {
      throw new PreparedLiveTeamPeopleError('identity_changed')
    }
    rosterIdentity = await resolveStoredUoaSessionIdentity(prisma, {
      organizationId: stableInput.organizationId,
      userId: stableInput.userId,
    }) ?? undefined
  }
  let productLink: ProductLinkSnapshot | null = null
  let sourceProductLink: ProductLinkSnapshot | null = null
  let sourceOrganizationExternalOrgId: string | null = null
  if (isBound) {
    if (!rosterIdentity || team.project.organization.externalOrgId !== rosterIdentity.organizationId
      || team.externalOrgId !== rosterIdentity.organizationId || !team.externalTeamId
      || rosterIdentity.tokenVersion === null
      || !validIdentityTransition(rosterIdentity, stableInput.identityTransition)) {
      throw new PreparedLiveTeamPeopleError('identity_changed')
    }
    productLink = await readProductLink(prisma, stableInput.organizationId, stableInput.userId)
    if (stableInput.identityTransition) {
      const sourceOrganization = await prisma.organization.findUnique({
        where: { id: stableInput.identityTransition.fromOrganizationId }, select: { externalOrgId: true },
      })
      sourceOrganizationExternalOrgId = sourceOrganization?.externalOrgId ?? null
      if (sourceOrganizationExternalOrgId !== stableInput.identityTransition.from.organizationId) {
        throw new PreparedLiveTeamPeopleError('identity_changed')
      }
      sourceProductLink = await readProductLink(prisma,
        stableInput.identityTransition.fromOrganizationId, stableInput.userId)
      assertLinkMatches(sourceProductLink, stableInput.identityTransition.from)
      assertLinkMatches(
        productLink,
        stableInput.identityTransition.fromOrganizationId === stableInput.organizationId
          ? stableInput.identityTransition.from : rosterIdentity,
      )
    } else {
      assertLinkMatches(productLink, rosterIdentity)
    }
  }
  const people = await listLiveTeamPeopleWithNames(prisma, {
    ...stableInput,
    ...(rosterIdentity ? { uoaIdentity: rosterIdentity } : {}),
  }, deps)
  if (productLink) {
    const afterRoster = await readProductLink(prisma, stableInput.organizationId, stableInput.userId)
    const afterSource = stableInput.identityTransition
      ? await readProductLink(prisma, stableInput.identityTransition.fromOrganizationId, stableInput.userId)
      : null
    if (!sameProductLink(productLink, afterRoster)
      || (sourceProductLink && !sameProductLink(sourceProductLink, afterSource))) {
      throw new PreparedLiveTeamPeopleError('identity_changed')
    }
  }
  if (!isBound && (stableInput.identityTransition || stableInput.uoaIdentity || stableInput.allowStoredIdentity)) {
    throw new PreparedLiveTeamPeopleError('identity_changed')
  }
  const principals = team.externalOrgId || team.externalTeamId
    ? await prisma.organizationPrincipal.findMany({
      where: { organizationId: stableInput.organizationId, userId: { in: people.map(({ userId }) => userId) } },
      select: { userId: true, uoaSub: true },
    })
    : []
  const receipt = Object.freeze(Object.create(null)) as PreparedLiveTeamPeopleRead
  const principalSubjects = new Map(principals.map(({ userId, uoaSub }) => [userId, uoaSub]))
  if (productLink && rosterIdentity
    && principalSubjects.get(stableInput.userId) !== rosterIdentity.subject) {
    throw new PreparedLiveTeamPeopleError('identity_changed')
  }
  preparedPeople.set(receipt, {
    organizationId: stableInput.organizationId,
    teamId: stableInput.teamId,
    userId: stableInput.userId,
    identity: productLink && rosterIdentity ? { ...rosterIdentity } : undefined,
    identityTransition: stableInput.identityTransition ? {
      from: { ...stableInput.identityTransition.from },
      fromOrganizationId: stableInput.identityTransition.fromOrganizationId,
      to: { ...stableInput.identityTransition.to },
    } : undefined,
    allowStoredIdentity: Boolean(stableInput.allowStoredIdentity),
    organizationExternalOrgId: team.project.organization.externalOrgId,
    externalOrgId: team.externalOrgId,
    externalTeamId: team.externalTeamId,
    principalSubjects,
    sourceOrganizationExternalOrgId,
    sourceProductLink,
    targetProductLink: productLink,
    people,
    issuedAt: Date.now(),
  })
  return receipt
}

/** Consume once inside the caller's transaction; stale, transferred and remapped receipts fail closed. */
export const consumePreparedLiveTeamPeople = async (
  prisma: PreparedPeoplePrisma,
  receipt: PreparedLiveTeamPeopleRead,
  input: PreparedLiveTeamPeopleInput,
  deps: UoaRosterDeps = {},
): Promise<LiveTeamPersonWithName[]> => {
  const stableInput = snapshotInput(input)
  const prepared = preparedPeople.get(receipt)
  preparedPeople.delete(receipt)
  if (!prepared) throw new PreparedLiveTeamPeopleError('invalid')
  if (Date.now() - prepared.issuedAt > 1_000) throw new PreparedLiveTeamPeopleError('expired')
  if (prepared.organizationId !== stableInput.organizationId
    || prepared.teamId !== stableInput.teamId
    || prepared.userId !== stableInput.userId
    || prepared.allowStoredIdentity !== Boolean(stableInput.allowStoredIdentity)
    || (prepared.targetProductLink && (!sameIdentity(prepared.identity,
      stableInput.uoaIdentity ?? (stableInput.allowStoredIdentity ? prepared.identity : undefined))
      || !sameIdentityTransition(prepared.identityTransition, stableInput.identityTransition)
      || !validIdentityTransition(stableInput.uoaIdentity ?? prepared.identity, stableInput.identityTransition)))) {
    throw new PreparedLiveTeamPeopleError('invalid')
  }

  const team = await prisma.team.findFirst({
    where: { id: stableInput.teamId, project: { organizationId: stableInput.organizationId } },
    select: { externalOrgId: true, externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } },
  })
  if (!team || team.project.organization.externalOrgId !== prepared.organizationExternalOrgId
    || team.externalOrgId !== prepared.externalOrgId || team.externalTeamId !== prepared.externalTeamId) {
    throw new PreparedLiveTeamPeopleError('binding_changed')
  }

  if (prepared.targetProductLink) {
    const currentTargetLink = await readProductLink(prisma, stableInput.organizationId, stableInput.userId)
    const previousIdentity = prepared.identityTransition?.from ?? prepared.identity
    const currentSourceLink = prepared.identityTransition
      ? await readProductLink(prisma, prepared.identityTransition.fromOrganizationId, stableInput.userId)
      : null
    const currentSourceOrganization = prepared.identityTransition
      ? await prisma.organization.findUnique({ where: { id: prepared.identityTransition.fromOrganizationId },
        select: { externalOrgId: true } })
      : null
    const expectedTargetIdentity = prepared.identityTransition?.fromOrganizationId === stableInput.organizationId
      ? prepared.identityTransition.from : prepared.identity
    if (!sameProductLink(prepared.targetProductLink, currentTargetLink) || !prepared.identity
      || !expectedTargetIdentity || !sameLinkIdentity(currentTargetLink, expectedTargetIdentity)
      || (prepared.sourceProductLink && (!sameProductLink(prepared.sourceProductLink, currentSourceLink)
        || !prepared.identityTransition || !previousIdentity
        || currentSourceOrganization?.externalOrgId !== prepared.sourceOrganizationExternalOrgId
        || !sameLinkIdentity(currentSourceLink, previousIdentity)))
      || !sameIdentity(prepared.identity,
        stableInput.uoaIdentity ?? (stableInput.allowStoredIdentity ? prepared.identity : undefined))
      || !validIdentityTransition(stableInput.uoaIdentity ?? prepared.identity,
        stableInput.identityTransition)) {
      throw new PreparedLiveTeamPeopleError('identity_changed')
    }
  } else if (prepared.externalOrgId === null && prepared.externalTeamId === null) {
    if (deps.uoaConfigured ?? isUoaDeploymentConfigured()) {
      throw new PreparedLiveTeamPeopleError('identity_changed')
    }
    const activeLocalMembers = await prisma.teamMember.findMany({
      where: { teamId: stableInput.teamId, userId: { in: prepared.people.map(({ userId }) => userId) },
        user: { organizationMembers: { some: {
          organizationId: stableInput.organizationId, deactivatedAt: null,
        } } } },
      select: { userId: true },
    })
    const activeIds = new Set(activeLocalMembers.map(({ userId }) => userId))
    return prepared.people.filter(({ userId }) => activeIds.has(userId))
  }

  const principals = await prisma.organizationPrincipal.findMany({
    where: { organizationId: stableInput.organizationId, userId: { in: [...prepared.principalSubjects.keys()] } },
    select: { userId: true, uoaSub: true },
  })
  const currentIds = new Set(principals.filter(({ userId, uoaSub }) =>
    prepared.principalSubjects.get(userId) === uoaSub).map(({ userId }) => userId))
  return prepared.people.filter(({ userId }) => currentIds.has(userId))
}

const readProductLink = async (
  prisma: PreparedPeoplePrisma,
  organizationId: string,
  userId: string,
): Promise<ProductLinkSnapshot | null> => prisma.productAccountLink.findUnique({
  where: { organizationId_userId_productSlug: {
    organizationId, userId, productSlug: 'nessie',
  } },
  select: { status: true, uoaSub: true, uoaTokenVersion: true },
})

function assertLinkMatches(
  link: ProductLinkSnapshot | null,
  identity: UoaSessionIdentity,
): asserts link is ProductLinkSnapshot {
  if (!link || link.status !== 'linked' || link.uoaSub !== identity.subject
    || link.uoaTokenVersion !== identity.tokenVersion) {
    throw new PreparedLiveTeamPeopleError('identity_changed')
  }
}

const sameProductLink = (
  left: ProductLinkSnapshot | null,
  right: ProductLinkSnapshot | null,
): boolean => Boolean(left && right && left.status === right.status
  && left.uoaSub === right.uoaSub && left.uoaTokenVersion === right.uoaTokenVersion)

const sameLinkIdentity = (link: ProductLinkSnapshot | null, identity: UoaSessionIdentity): boolean => Boolean(link
  && link.status === 'linked' && link.uoaSub === identity.subject
  && link.uoaTokenVersion === identity.tokenVersion)

const sameIdentity = (
  left: UoaSessionIdentity | undefined,
  right: UoaSessionIdentity | undefined,
): boolean => left === undefined ? right === undefined : Boolean(right
  && left.subject === right.subject && left.organizationId === right.organizationId
  && left.teamId === right.teamId && left.tokenVersion === right.tokenVersion)

const validIdentityTransition = (
  rosterIdentity: UoaSessionIdentity | undefined,
  transition: UoaIdentityTransition | undefined,
): boolean => {
  if (!transition) return true
  return Boolean(rosterIdentity && sameIdentity(rosterIdentity, transition.to)
    && transition.from.subject === transition.to.subject
    && transition.from.tokenVersion !== null && transition.to.tokenVersion !== null
    && transition.to.tokenVersion >= transition.from.tokenVersion)
}

const sameIdentityTransition = (
  left: UoaIdentityTransition | undefined,
  right: UoaIdentityTransition | undefined,
): boolean => left === undefined ? right === undefined : Boolean(right
  && left.fromOrganizationId === right.fromOrganizationId
  && sameIdentity(left.from, right.from) && sameIdentity(left.to, right.to))

const snapshotInput = (input: PreparedLiveTeamPeopleInput): PreparedLiveTeamPeopleInput => ({
  ...input,
  ...(input.uoaIdentity ? { uoaIdentity: { ...input.uoaIdentity } } : {}),
  ...(input.identityTransition ? { identityTransition: {
    from: { ...input.identityTransition.from },
    fromOrganizationId: input.identityTransition.fromOrganizationId,
    to: { ...input.identityTransition.to },
  } } : {}),
})

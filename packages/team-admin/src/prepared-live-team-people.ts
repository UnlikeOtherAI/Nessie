import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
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
  organizationExternalOrgId: string | null
  externalOrgId: string | null
  externalTeamId: string | null
  principalSubjects: Map<string, string | null>
  productLink: ProductLinkSnapshot | null
  people: LiveTeamPersonWithName[]
  issuedAt: number
}

const preparedPeople = new WeakMap<PreparedLiveTeamPeopleRead, PreparedPeopleRecord>()

export class PreparedLiveTeamPeopleError extends Error {
  constructor(readonly code: 'target_missing' | 'invalid' | 'binding_changed' | 'identity_changed') {
    super(`Prepared team roster ${code.replaceAll('_', ' ')}.`)
    this.name = 'PreparedLiveTeamPeopleError'
  }
}

type PreparedPeoplePrisma = LiveTeamPeoplePrisma & Pick<PrismaClient, 'organizationMember'>
type ProductLinkSnapshot = {
  status: string
  activeOrgId: string | null
  activeTeamId: string | null
  uoaSub: string | null
  uoaTokenVersion: number | null
}
export type PreparedLiveTeamPeopleInput = {
  organizationId: string
  teamId: string
  userId: string
  uoaIdentity?: UoaSessionIdentity
  identityTransition?: UoaIdentityTransition
}

/** A refresh may rotate only the captured session epoch/team for the same UOA subject and org. */
export type UoaIdentityTransition = { from: UoaSessionIdentity; to: UoaSessionIdentity }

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
  let productLink: ProductLinkSnapshot | null = null
  if (isBound) {
    if (!stableInput.uoaIdentity || team.project.organization.externalOrgId !== stableInput.uoaIdentity.organizationId
      || team.externalOrgId !== stableInput.uoaIdentity.organizationId || !team.externalTeamId
      || stableInput.uoaIdentity.tokenVersion === null
      || !validIdentityTransition(stableInput.uoaIdentity, stableInput.identityTransition)) {
      throw new PreparedLiveTeamPeopleError('identity_changed')
    }
    productLink = await readProductLink(prisma, stableInput)
    assertLinkMatches(productLink, stableInput.identityTransition?.from ?? stableInput.uoaIdentity)
  }
  const people = await listLiveTeamPeopleWithNames(prisma, stableInput, deps)
  if (productLink) {
    const afterRoster = await readProductLink(prisma, stableInput)
    if (!sameProductLink(productLink, afterRoster)) throw new PreparedLiveTeamPeopleError('identity_changed')
  }
  if (!isBound && (stableInput.identityTransition || stableInput.uoaIdentity)) {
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
  if (productLink && stableInput.uoaIdentity && principalSubjects.get(stableInput.userId) !== stableInput.uoaIdentity.subject) {
    throw new PreparedLiveTeamPeopleError('identity_changed')
  }
  preparedPeople.set(receipt, {
    organizationId: stableInput.organizationId,
    teamId: stableInput.teamId,
    userId: stableInput.userId,
    identity: productLink && stableInput.uoaIdentity ? { ...stableInput.uoaIdentity } : undefined,
    identityTransition: stableInput.identityTransition ? {
      from: { ...stableInput.identityTransition.from }, to: { ...stableInput.identityTransition.to },
    } : undefined,
    organizationExternalOrgId: team.project.organization.externalOrgId,
    externalOrgId: team.externalOrgId,
    externalTeamId: team.externalTeamId,
    principalSubjects,
    productLink,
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
): Promise<LiveTeamPersonWithName[]> => {
  const stableInput = snapshotInput(input)
  const prepared = preparedPeople.get(receipt)
  preparedPeople.delete(receipt)
  if (!prepared || Date.now() - prepared.issuedAt > 1_000
    || prepared.organizationId !== stableInput.organizationId
    || prepared.teamId !== stableInput.teamId
    || prepared.userId !== stableInput.userId
    || (prepared.productLink && (!sameIdentity(prepared.identity, stableInput.uoaIdentity)
      || !sameIdentityTransition(prepared.identityTransition, stableInput.identityTransition)
      || !validIdentityTransition(stableInput.uoaIdentity, stableInput.identityTransition)))) {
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

  if (prepared.productLink) {
    const currentLink = await readProductLink(prisma, stableInput)
    const previousIdentity = prepared.identityTransition?.from ?? prepared.identity
    if (!sameProductLink(prepared.productLink, currentLink) || !previousIdentity
      || !sameLinkIdentity(currentLink, previousIdentity)
      || !sameIdentity(prepared.identity, stableInput.uoaIdentity)
      || !validIdentityTransition(stableInput.uoaIdentity, stableInput.identityTransition)) {
      throw new PreparedLiveTeamPeopleError('identity_changed')
    }
  } else if (prepared.externalOrgId === null && prepared.externalTeamId === null) {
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
  input: Pick<PreparedLiveTeamPeopleInput, 'organizationId' | 'userId'>,
): Promise<ProductLinkSnapshot | null> => prisma.productAccountLink.findUnique({
  where: { organizationId_userId_productSlug: {
    organizationId: input.organizationId, userId: input.userId, productSlug: 'nessie',
  } },
  select: { status: true, activeOrgId: true, activeTeamId: true, uoaSub: true, uoaTokenVersion: true },
})

const assertLinkMatches = (
  link: ProductLinkSnapshot | null,
  identity: UoaSessionIdentity,
): asserts link is ProductLinkSnapshot => {
  if (!link || link.status !== 'linked' || link.activeOrgId !== identity.organizationId
    || link.activeTeamId !== identity.teamId || link.uoaSub !== identity.subject
    || link.uoaTokenVersion !== identity.tokenVersion) {
    throw new PreparedLiveTeamPeopleError('identity_changed')
  }
}

const sameProductLink = (
  left: ProductLinkSnapshot | null,
  right: ProductLinkSnapshot | null,
): boolean => Boolean(left && right && left.status === right.status
  && left.activeOrgId === right.activeOrgId && left.activeTeamId === right.activeTeamId
  && left.uoaSub === right.uoaSub && left.uoaTokenVersion === right.uoaTokenVersion)

const sameLinkIdentity = (link: ProductLinkSnapshot | null, identity: UoaSessionIdentity): boolean => Boolean(link
  && link.status === 'linked' && link.activeOrgId === identity.organizationId && link.activeTeamId === identity.teamId
  && link.uoaSub === identity.subject && link.uoaTokenVersion === identity.tokenVersion)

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
    && transition.from.organizationId === transition.to.organizationId
    && transition.from.subject === transition.to.subject
    && transition.from.tokenVersion !== null && transition.to.tokenVersion !== null
    && transition.to.tokenVersion >= transition.from.tokenVersion)
}

const sameIdentityTransition = (
  left: UoaIdentityTransition | undefined,
  right: UoaIdentityTransition | undefined,
): boolean => left === undefined ? right === undefined : Boolean(right
  && sameIdentity(left.from, right.from) && sameIdentity(left.to, right.to))

const snapshotInput = (input: PreparedLiveTeamPeopleInput): PreparedLiveTeamPeopleInput => ({
  ...input,
  ...(input.uoaIdentity ? { uoaIdentity: { ...input.uoaIdentity } } : {}),
  ...(input.identityTransition ? { identityTransition: {
    from: { ...input.identityTransition.from }, to: { ...input.identityTransition.to },
  } } : {}),
})

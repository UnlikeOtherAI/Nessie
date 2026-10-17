import type { Prisma, PrismaClient } from '@prisma/client'
import type { AgentOwner, AgentRecord, UoaSessionIdentity } from '@nessie/schemas'
import { isUoaDeploymentConfigured } from '@nessie/runtime'

import {
  consumePreparedLiveTeamPeople,
  prepareLiveTeamPeopleWithNames,
  type PreparedLiveTeamPeopleRead,
} from './prepared-live-team-people.js'
import type { LiveTeamPeoplePrisma } from './live-team-people.js'
import { listLiveTeamPeopleWithNames } from './live-team-people.js'
import { UoaRosterIdentityError, type UoaRosterDeps } from './uoa-org-roster.js'

export type AgentOwnerActor = {
  authorizationMode?: 'request' | 'stored-background'
  userId: string
  uoaIdentity?: UoaSessionIdentity
}

declare const agentOwnerTransactionAdmissionBrand: unique symbol
export type AgentOwnerTransactionAdmission = { readonly [agentOwnerTransactionAdmissionBrand]: true }

type AgentOwnerTransactionAdmissionRecord = {
  transaction: object
  organizationId: string
  teamId: string
  actor: AgentOwnerActor
  ownerUserIds: ReadonlySet<string>
  remainingAgentCreations: number
  binding: { organizationExternalOrgId: string | null; externalOrgId: string | null; externalTeamId: string | null }
}

const agentOwnerTransactionAdmissions = new WeakMap<
  AgentOwnerTransactionAdmission,
  AgentOwnerTransactionAdmissionRecord
>()

export class AgentOwnerNotActiveMemberError extends Error {
  override readonly name = 'AgentOwnerNotActiveMemberError'
}

type AgentOwnerTeamAuthority = {
  externalOrgId: string | null
  externalTeamId: string | null
  project: { organization: { externalOrgId: string | null } }
}

const readAgentOwnerTeamAuthority = async (
  prisma: Pick<PrismaClient, 'team'>,
  organizationId: string,
  teamId: string,
): Promise<AgentOwnerTeamAuthority> => {
  const team = await prisma.team.findFirst({
    where: { id: teamId, project: { organizationId } },
    select: {
      externalOrgId: true,
      externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } },
    },
  })
  if (!team) throw new UoaRosterIdentityError('The agent owner team no longer exists.')
  const externalOrgId = team.project.organization.externalOrgId
  if (externalOrgId && (team.externalOrgId !== externalOrgId || !team.externalTeamId)) {
    throw new UoaRosterIdentityError('The agent owner team has an incomplete UOA binding.')
  }
  if (!externalOrgId && (team.externalOrgId || team.externalTeamId)) {
    throw new UoaRosterIdentityError('The agent owner team has a UOA binding without a bound organization.')
  }
  return team
}

/** Prepare the exact-team roster before a write transaction; local writes retain their product rule. */
export const prepareAgentOwnerAdmission = async (
  prisma: AgentOwnerReadPrisma,
  input: { organizationId: string; teamId: string; actor?: AgentOwnerActor },
  deps: UoaRosterDeps = {},
): Promise<PreparedLiveTeamPeopleRead | null> => {
  const team = await readAgentOwnerTeamAuthority(prisma, input.organizationId, input.teamId)
  const bound = team.project.organization.externalOrgId !== null
  if (!bound) {
    if (input.actor?.authorizationMode === 'stored-background' || isUoaDeploymentConfigured()) {
      throw new UoaRosterIdentityError('A UOA deployment cannot admit an agent owner from local membership rows.')
    }
    return null
  }
  const allowStoredIdentity = input.actor?.authorizationMode === 'stored-background'
  if (!input.actor || (allowStoredIdentity && input.actor.uoaIdentity)
    || (!allowStoredIdentity && !input.actor.uoaIdentity)) {
    throw new UoaRosterIdentityError('A current UOA identity is required to admit an agent owner.')
  }
  return prepareLiveTeamPeopleWithNames(prisma, {
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.actor.userId,
    ...(input.actor.uoaIdentity ? { uoaIdentity: input.actor.uoaIdentity } : {}),
    ...(allowStoredIdentity ? { allowStoredIdentity: true } : {}),
  }, deps)
}

/** Consume one fresh UOA roster for the exact owner set within an atomic multi-create transaction. */
export const consumeAgentOwnerTransactionAdmission = async (
  prisma: Prisma.TransactionClient,
  input: {
    organizationId: string
    teamId: string
    actor: AgentOwnerActor
    ownerUserIds: readonly string[]
    agentCreationCount: number
    preparedRoster: PreparedLiveTeamPeopleRead | null
  },
  deps: UoaRosterDeps = {},
): Promise<AgentOwnerTransactionAdmission | null> => {
  const ownerUserIds = new Set(input.ownerUserIds)
  if (ownerUserIds.size === 0) return null
  if (!Number.isSafeInteger(input.agentCreationCount) || input.agentCreationCount < 1) {
    throw new UoaRosterIdentityError('The agent owner transaction scope is invalid.')
  }
  const team = await readAgentOwnerTeamAuthority(prisma, input.organizationId, input.teamId)
  const organizationExternalOrgId = team.project.organization.externalOrgId
  const bound = organizationExternalOrgId !== null
  if (!bound) {
    if (input.preparedRoster || input.actor.authorizationMode === 'stored-background'
      || (deps.uoaConfigured ?? isUoaDeploymentConfigured())) {
      throw new UoaRosterIdentityError('A UOA deployment cannot admit agent owners from local membership rows.')
    }
    return null
  }
  if (!input.preparedRoster) {
    throw new UoaRosterIdentityError('A prepared current UOA team roster is required to admit these agent owners.')
  }
  const allowStoredIdentity = input.actor.authorizationMode === 'stored-background'
  if (allowStoredIdentity === Boolean(input.actor.uoaIdentity)) {
    throw new UoaRosterIdentityError('The agent owner actor identity mode is invalid.')
  }
  const people = await consumePreparedLiveTeamPeople(prisma, input.preparedRoster, {
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.actor.userId,
    ...(input.actor.uoaIdentity ? { uoaIdentity: input.actor.uoaIdentity } : {}),
    ...(allowStoredIdentity ? { allowStoredIdentity: true } : {}),
  }, deps)
  const liveUserIds = new Set(people.map(({ userId }) => userId))
  for (const ownerUserId of ownerUserIds) {
    if (!liveUserIds.has(ownerUserId)) throw new AgentOwnerNotActiveMemberError()
  }
  const admission = Object.freeze(Object.create(null)) as AgentOwnerTransactionAdmission
  agentOwnerTransactionAdmissions.set(admission, {
    transaction: prisma,
    organizationId: input.organizationId,
    teamId: input.teamId,
    actor: {
      authorizationMode: allowStoredIdentity ? 'stored-background' : 'request',
      userId: input.actor.userId,
      ...(input.actor.uoaIdentity ? { uoaIdentity: { ...input.actor.uoaIdentity } } : {}),
    },
    ownerUserIds,
    remainingAgentCreations: input.agentCreationCount,
    binding: { organizationExternalOrgId, externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId },
  })
  return admission
}

/** Read response profiles first, then prepare the one-use write receipt last. */
export const prepareAgentOwnerMutationRead = async (
  prisma: AgentOwnerReadPrisma,
  input: {
    organizationId: string
    teamId: string
    actor?: AgentOwnerActor
    ownerUserIds: readonly string[]
    authorizeOwnerUserId?: string
  },
  deps: UoaRosterDeps = {},
): Promise<{ ownerProfiles: Map<string, AgentOwner>; preparedRoster: PreparedLiveTeamPeopleRead | null }> => {
  const ownerUserIds = [...new Set(input.ownerUserIds)]
  const ownerProfiles = ownerUserIds.length > 0
    ? await resolveAgentOwnerProfiles(prisma, {
      organizationId: input.organizationId,
      ownerUserIds,
      teamId: input.teamId,
      ...(input.actor?.uoaIdentity ? { uoaIdentity: input.actor.uoaIdentity } : {}),
      ...(input.actor?.authorizationMode === 'stored-background' ? {
        allowStoredIdentity: true,
        userId: input.actor.userId,
      } : {}),
    }, deps)
    : new Map<string, AgentOwner>()
  const preparedRoster = input.authorizeOwnerUserId
    ? await prepareAgentOwnerAdmission(prisma, {
      organizationId: input.organizationId,
      teamId: input.teamId,
      ...(input.actor ? { actor: input.actor } : {}),
    }, deps)
    : null
  return { ownerProfiles, preparedRoster }
}

export const withAgentOwnerProjection = (
  record: AgentRecord,
  ownerUserId: string | null | undefined,
  ownerProfiles: ReadonlyMap<string, AgentOwner>,
): AgentRecord => ({
  ...record,
  owner: ownerUserId ? ownerProfiles.get(ownerUserId) ?? { userId: ownerUserId, ownerState: 'unknown' } : null,
})

/** Consume the live owner roster inside the write transaction, or use the true local membership rule. */
export const assertAgentOwnerOnCurrentTeam = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: {
    organizationId: string
    teamId: string
    ownerUserId: string
    actor?: AgentOwnerActor
    preparedRoster?: PreparedLiveTeamPeopleRead | null
    transactionAdmission?: AgentOwnerTransactionAdmission | null
  },
): Promise<void> => {
  const team = await readAgentOwnerTeamAuthority(prisma, input.organizationId, input.teamId)
  const bound = team.project.organization.externalOrgId !== null
  if (bound) {
    if (input.transactionAdmission) {
      const admission = agentOwnerTransactionAdmissions.get(input.transactionAdmission)
      if (!admission || admission.transaction !== prisma || admission.organizationId !== input.organizationId
        || admission.teamId !== input.teamId || !admission.ownerUserIds.has(input.ownerUserId)
        || admission.remainingAgentCreations < 1 || input.preparedRoster
        || !sameOwnerActor(admission.actor, input.actor)
        || admission.binding.organizationExternalOrgId !== team.project.organization.externalOrgId
        || admission.binding.externalOrgId !== team.externalOrgId
        || admission.binding.externalTeamId !== team.externalTeamId) {
        throw new UoaRosterIdentityError('The agent owner admission does not match this transaction.')
      }
      admission.remainingAgentCreations -= 1
      return
    }
    const allowStoredIdentity = input.actor?.authorizationMode === 'stored-background'
    if (!input.preparedRoster || !input.actor
      || (allowStoredIdentity && input.actor.uoaIdentity)
      || (!allowStoredIdentity && !input.actor.uoaIdentity)) {
      throw new UoaRosterIdentityError('A prepared current UOA team roster is required to admit this agent owner.')
    }
    const people = await consumePreparedLiveTeamPeople(prisma, input.preparedRoster, {
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.actor.userId,
      ...(input.actor.uoaIdentity ? { uoaIdentity: input.actor.uoaIdentity } : {}),
      ...(allowStoredIdentity ? { allowStoredIdentity: true } : {}),
    })
    if (!people.some((person) => person.userId === input.ownerUserId)) {
      throw new AgentOwnerNotActiveMemberError()
    }
    return
  }
  if (input.transactionAdmission) {
    throw new UoaRosterIdentityError('A UOA owner admission cannot authorize an unbound local team.')
  }
  if (isUoaDeploymentConfigured()) {
    throw new UoaRosterIdentityError('A UOA deployment cannot admit an agent owner from local membership rows.')
  }
  const membership = await prisma.organizationMember.findFirst({
    where: { deactivatedAt: null, organizationId: input.organizationId, userId: input.ownerUserId },
    select: { id: true },
  })
  if (!membership) throw new AgentOwnerNotActiveMemberError()
}

const sameOwnerActor = (expected: AgentOwnerActor, actual: AgentOwnerActor | undefined): boolean => {
  if (!actual || expected.userId !== actual.userId
    || (expected.authorizationMode ?? 'request') !== (actual.authorizationMode ?? 'request')) return false
  const left = expected.uoaIdentity
  const right = actual.uoaIdentity
  return left === undefined ? right === undefined : Boolean(right
    && left.organizationId === right.organizationId && left.subject === right.subject
    && left.teamId === right.teamId && left.tokenVersion === right.tokenVersion)
}

export type AgentOwnerReadPrisma = LiveTeamPeoplePrisma & Pick<PrismaClient, 'organizationMember' | 'user'>

/**
 * Resolve owner state only within the selected team. A live UOA roster is the
 * bound source; local profile fields are available only to a genuine local
 * install, where old owner lifecycle behavior remains meaningful.
 */
export const resolveAgentOwnerProfiles = async (
  prisma: AgentOwnerReadPrisma,
  input: {
    organizationId: string
    ownerUserIds: readonly string[]
    teamId: string
    uoaIdentity?: UoaSessionIdentity
    allowStoredIdentity?: boolean
    userId?: string
  },
  deps: UoaRosterDeps = {},
): Promise<Map<string, AgentOwner>> => {
  const ownerUserIds = [...new Set(input.ownerUserIds)]
  const owners = new Map<string, AgentOwner>()
  if (ownerUserIds.length === 0) return owners

  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: {
      externalOrgId: true,
      externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } },
    },
  })
  if (!team) return owners

  const externalOrgId = team.project.organization.externalOrgId
  const hasTeamBinding = team.externalOrgId !== null || team.externalTeamId !== null
  if (!externalOrgId && !hasTeamBinding) {
    if (input.allowStoredIdentity || isUoaDeploymentConfigured()) {
      throw new UoaRosterIdentityError('A UOA deployment cannot use local agent-owner profile rows.')
    }
    const members = await prisma.organizationMember.findMany({
      where: { organizationId: input.organizationId, userId: { in: ownerUserIds } },
      select: {
        deactivatedAt: true,
        user: { select: { avatarAttachmentId: true, displayName: true, id: true } },
      },
    })
    for (const member of members) {
      owners.set(member.user.id, {
        userId: member.user.id,
        ownerState: member.deactivatedAt === null ? 'active' : 'deactivated',
        ...(member.user.displayName ? { displayName: member.user.displayName } : {}),
        ...(member.user.avatarAttachmentId ? { avatarAttachmentId: member.user.avatarAttachmentId } : {}),
      })
    }
    return owners
  }

  const people = await listLiveTeamPeopleWithNames(prisma, {
    organizationId: input.organizationId,
    teamId: input.teamId,
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
    ...(input.allowStoredIdentity ? { allowStoredIdentity: true, userId: input.userId } : {}),
  }, deps)
  const current = new Map(people.map((person) => [person.userId, person]))
  for (const userId of ownerUserIds) {
    const person = current.get(userId)
    owners.set(userId, {
      userId,
      ownerState: person ? 'active' : 'unknown',
      ...(person?.displayName ? { displayName: person.displayName } : {}),
    })
  }
  return owners
}

/** Hydrate an already mapped record after its write transaction has ended. */
export const hydrateAgentOwnerRecord = async (
  prisma: AgentOwnerReadPrisma,
  record: AgentRecord,
  input: { organizationId: string; teamId: string; uoaIdentity?: UoaSessionIdentity },
): Promise<AgentRecord> => {
  if (!record.ownerUserId) return { ...record, owner: null }
  const owners = await resolveAgentOwnerProfiles(prisma, {
    organizationId: input.organizationId,
    ownerUserIds: [record.ownerUserId],
    teamId: input.teamId,
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
  })
  return {
    ...record,
    owner: owners.get(record.ownerUserId) ?? { userId: record.ownerUserId, ownerState: 'unknown' },
  }
}

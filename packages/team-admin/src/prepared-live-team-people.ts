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
  organizationExternalOrgId: string | null
  externalOrgId: string | null
  externalTeamId: string | null
  principalSubjects: Map<string, string | null>
  people: LiveTeamPersonWithName[]
  issuedAt: number
}

const preparedPeople = new WeakMap<PreparedLiveTeamPeopleRead, PreparedPeopleRecord>()

export class PreparedLiveTeamPeopleError extends Error {
  constructor(readonly code: 'target_missing' | 'invalid' | 'binding_changed') {
    super(`Prepared team roster ${code.replaceAll('_', ' ')}.`)
    this.name = 'PreparedLiveTeamPeopleError'
  }
}

type PreparedPeoplePrisma = LiveTeamPeoplePrisma & Pick<PrismaClient, 'organizationMember'>
type ExactTeamPeopleInput = {
  organizationId: string
  teamId: string
  userId: string
  uoaIdentity?: UoaSessionIdentity
}

/** Capture one exact-team roster for a mutation that must apply it after taking a database lock. */
export const prepareLiveTeamPeopleWithNames = async (
  prisma: PreparedPeoplePrisma,
  input: ExactTeamPeopleInput,
  deps: UoaRosterDeps = {},
): Promise<PreparedLiveTeamPeopleRead> => {
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: { externalOrgId: true, externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } },
  })
  if (!team) throw new PreparedLiveTeamPeopleError('target_missing')
  if ((team.project.organization.externalOrgId || team.externalOrgId || team.externalTeamId)
    && !input.uoaIdentity) throw new PreparedLiveTeamPeopleError('invalid')
  const people = await listLiveTeamPeopleWithNames(prisma, input, deps)
  const principals = team.externalOrgId || team.externalTeamId
    ? await prisma.organizationPrincipal.findMany({
      where: { organizationId: input.organizationId, userId: { in: people.map(({ userId }) => userId) } },
      select: { userId: true, uoaSub: true },
    })
    : []
  const receipt = Object.freeze(Object.create(null)) as PreparedLiveTeamPeopleRead
  preparedPeople.set(receipt, {
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.userId,
    identity: input.uoaIdentity,
    organizationExternalOrgId: team.project.organization.externalOrgId,
    externalOrgId: team.externalOrgId,
    externalTeamId: team.externalTeamId,
    principalSubjects: new Map(principals.map(({ userId, uoaSub }) => [userId, uoaSub])),
    people,
    issuedAt: Date.now(),
  })
  return receipt
}

/** Consume once inside the caller's transaction; stale, transferred and remapped receipts fail closed. */
export const consumePreparedLiveTeamPeople = async (
  prisma: PreparedPeoplePrisma,
  receipt: PreparedLiveTeamPeopleRead,
  input: ExactTeamPeopleInput,
): Promise<LiveTeamPersonWithName[]> => {
  const prepared = preparedPeople.get(receipt)
  preparedPeople.delete(receipt)
  if (!prepared || Date.now() - prepared.issuedAt > 1_000
    || prepared.organizationId !== input.organizationId
    || prepared.teamId !== input.teamId
    || prepared.userId !== input.userId
    || JSON.stringify(prepared.identity ?? null) !== JSON.stringify(input.uoaIdentity ?? null)) {
    throw new PreparedLiveTeamPeopleError('invalid')
  }

  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: { externalOrgId: true, externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } },
  })
  if (!team || team.project.organization.externalOrgId !== prepared.organizationExternalOrgId
    || team.externalOrgId !== prepared.externalOrgId || team.externalTeamId !== prepared.externalTeamId) {
    throw new PreparedLiveTeamPeopleError('binding_changed')
  }

  if (prepared.externalOrgId === null && prepared.externalTeamId === null) {
    const activeLocalMembers = await prisma.teamMember.findMany({
      where: { teamId: input.teamId, userId: { in: prepared.people.map(({ userId }) => userId) },
        user: { organizationMembers: { some: {
          organizationId: input.organizationId, deactivatedAt: null,
        } } } },
      select: { userId: true },
    })
    const activeIds = new Set(activeLocalMembers.map(({ userId }) => userId))
    return prepared.people.filter(({ userId }) => activeIds.has(userId))
  }

  const principals = await prisma.organizationPrincipal.findMany({
    where: { organizationId: input.organizationId, userId: { in: [...prepared.principalSubjects.keys()] } },
    select: { userId: true, uoaSub: true },
  })
  const currentIds = new Set(principals.filter(({ userId, uoaSub }) =>
    prepared.principalSubjects.get(userId) === uoaSub).map(({ userId }) => userId))
  return prepared.people.filter(({ userId }) => currentIds.has(userId))
}

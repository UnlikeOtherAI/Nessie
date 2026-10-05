import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { AgentListingAudience, AgentListingStatus, PrismaClient } from '@prisma/client'

/**
 * Shared seeding for the Agent Store's database suites. Every row is the
 * suite's own (unique names, ids it created), every assertion is scoped to
 * those ids, and cleanup deletes only what it made: the database is shared
 * with every other suite running at the same time (docs/standards/testing.md
 * → "The shared database").
 */

export const dbTest = process.env.DATABASE_URL ? test : test.skip

export type MemberRole = 'owner' | 'admin' | 'member'

/** A team the way production makes one: its anchor project carries `Project.teamId`. */
export const createTeam = async (prisma: PrismaClient, organizationId: string, name: string) => {
  const anchor = await prisma.project.create({ data: { name: `${name} anchor`, organizationId } })
  const team = await prisma.team.create({ data: { name, projectId: anchor.id } })
  await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
  return team
}

export const createOrganization = (prisma: PrismaClient, label: string) =>
  prisma.organization.create({ data: { name: `agent-store-${label}-${randomUUID()}` } })

export const createMember = async (
  prisma: PrismaClient,
  organizationId: string,
  role: MemberRole,
  teamIds: readonly string[],
) => {
  const user = await prisma.user.create({
    data: { displayName: `Store ${role}`, email: `agent-store-${role}-${randomUUID()}@example.test` },
  })
  await prisma.organizationMember.create({ data: { organizationId, role, userId: user.id } })
  if (teamIds.length > 0) {
    await prisma.teamMember.createMany({ data: teamIds.map((teamId) => ({ role, teamId, userId: user.id })) })
  }
  return user
}

export const createListing = (prisma: PrismaClient, input: {
  audience?: AgentListingAudience | null
  category?: string
  createdByUserId: string
  description?: string
  name?: string
  organizationId: string
  role?: string
  sourceAgentId?: string | null
  status?: AgentListingStatus
  summary?: string
  teamId: string
}) => prisma.agentListing.create({
  data: {
    audience: input.audience ?? null,
    category: input.category ?? 'other',
    createdByUserId: input.createdByUserId,
    description: input.description ?? '',
    name: input.name ?? 'A listing',
    organizationId: input.organizationId,
    role: input.role ?? '',
    slug: `a-listing-${randomUUID()}`,
    sourceAgentId: input.sourceAgentId ?? null,
    status: input.status ?? 'draft',
    summary: input.summary ?? '',
    teamId: input.teamId,
  },
})

export const createVersion = (prisma: PrismaClient, input: {
  category?: string
  createdByUserId: string
  listingId: string
  number: number
  status: 'preparing' | 'failed' | 'draft' | 'in_review' | 'changes_requested'
    | 'published' | 'superseded' | 'rejected' | 'discarded'
}) => prisma.agentListingVersion.create({
  data: {
    audience: 'team',
    category: input.category ?? 'other',
    config: {},
    counts: {},
    createdByUserId: input.createdByUserId,
    description: 'Description',
    listingId: input.listingId,
    name: 'A listing',
    number: input.number,
    role: '',
    status: input.status,
    summary: 'Summary',
  },
})

/**
 * The refusal names the constraint, in whichever words Prisma carried the
 * database's answer. A unique violation is sometimes reported by its columns
 * rather than its index; `columns` accepts exactly that form, and only that.
 */
export const failsOn = (constraint: string, columns?: readonly string[]) => (error: unknown): boolean => {
  if (!(error instanceof Error)) return false
  const { code, meta } = error as Error & { code?: string; meta?: { target?: unknown } }
  if (`${error.message} ${JSON.stringify(meta ?? null)}`.includes(constraint)) return true
  return columns !== undefined && code === 'P2002' && JSON.stringify(meta?.target) === JSON.stringify(columns)
}

/**
 * Removes organisations in the order given, then the users. An organisation
 * whose team added another organisation's listing goes first: an install keeps
 * its listing as history, so the publisher cannot be deleted under it.
 */
export const removeTenants = async (
  prisma: PrismaClient,
  organizationIds: readonly string[],
  userIds: readonly string[],
): Promise<void> => {
  for (const id of organizationIds) await prisma.organization.deleteMany({ where: { id } })
  await prisma.user.deleteMany({ where: { id: { in: [...userIds] } } })
}

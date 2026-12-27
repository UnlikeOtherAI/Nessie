import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createRealtimeDeliveryEntitlements } from '../src/realtime/delivery-entitlements.js'
import { makeScopeChannel, matchesVisibilityWhere, teamWithoutGuests, type ScopeChannel } from './visibility-scope.fixture.js'

import {
  approvalVisibilityWhere,
  getApprovalRequest,
  getPendingApprovalCount,
  listApprovalRequests,
} from '../src/services/approvals.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const memberId = '00000000-0000-4000-8000-000000000002'
const ownerId = '00000000-0000-4000-8000-000000000003'
const requesterId = '00000000-0000-4000-8000-000000000004'
const privateChannelId = '00000000-0000-4000-8000-000000000005'
const teamId = '00000000-0000-4000-8000-000000000006'
const siblingTeamId = '00000000-0000-4000-8000-000000000007'
const makeChannel = (overrides: Partial<ScopeChannel> = {}): ScopeChannel =>
  makeScopeChannel({ organizationId, teamId }, { id: privateChannelId, ...overrides })

const actorCtx = (
  actorId: string, roles: string[] = [], selectedTeamId: string | null = teamId,
) => AuthorizedActionContextSchema.parse({
  actor: { actorType: 'user', actorId, roles },
  tenant: { organizationId, ...(selectedTeamId ? { teamId: selectedTeamId } : {}) },
  actionContext: { requestId: 'approval-visibility' },
})

/**
 * An approval with the actual channel/project/member relations Postgres filters.
 * No precomputed in-team flag may replace the selected-team predicate.
 */
type Row = {
  id: string
  organizationId: string
  channelId: string | null
  requesterId: string
  status: string
  reason: string
  taskId: string | null
  agentId: string
  channel: ScopeChannel | null
  createdAt: Date
  expiresAt: Date
  resolverId: string | null
  resolvedAt: Date | null
  resolution: string | null
  resolutionNote: string | null
  requiredApproverUserId: string | null
  requiredApproverRole: string | null
  continuationToken: string
  context: unknown
  action: string
  projectId: string | null
  teamId: string | null
  team: typeof teamWithoutGuests
  runId: string | null
  updatedAt: Date
}

const makeRow = (overrides: Partial<Row> = {}): Row => ({
  id: overrides.id ?? 'approval-1',
  organizationId: overrides.organizationId ?? organizationId,
  channelId: overrides.channel?.id ?? null,
  requesterId: overrides.requesterId ?? requesterId,
  status: overrides.status ?? 'pending',
  reason: overrides.reason ?? 'Agent wants to send an email',
  taskId: overrides.taskId ?? null,
  agentId: overrides.agentId ?? '00000000-0000-4000-8000-0000000000a0',
  channel: overrides.channel ?? null,
  createdAt: overrides.createdAt ?? new Date('2026-01-01T00:00:00Z'),
  expiresAt: overrides.expiresAt ?? new Date('2036-01-01T00:00:00Z'),
  resolverId: null,
  resolvedAt: null,
  resolution: null,
  resolutionNote: null,
  requiredApproverUserId: overrides.requiredApproverUserId ?? null,
  requiredApproverRole: null,
  continuationToken: 'token',
  context: null,
  action: 'send_email',
  projectId: null,
  teamId: null,
  team: teamWithoutGuests,
  runId: null,
  updatedAt: overrides.updatedAt ?? new Date('2026-01-01T00:00:00Z'),
  ...overrides,
})


const makePrisma = (rows: Row[]): PrismaClient =>
  ({
    approvalRequest: {
      findMany: async ({ where }: { where: Prisma.ApprovalRequestWhereInput }) =>
        rows.filter((row) => matchesVisibilityWhere(row, where)),
      findFirst: async ({ where }: { where: Prisma.ApprovalRequestWhereInput }) =>
        rows.find((row) => matchesVisibilityWhere(row, where)) ?? null,
      count: async ({ where }: { where: Prisma.ApprovalRequestWhereInput }) =>
        rows.filter((row) => matchesVisibilityWhere(row, where)).length,
    },
  }) as unknown as PrismaClient

test('an owner has ordinary visibility over unpinned approvals', () => {
  const where = approvalVisibilityWhere(actorCtx(ownerId, ['owner']))
  assert.equal(matchesVisibilityWhere(makeRow(), where), true)
})

test('a request raised in another team’s channel is invisible, to an owner and its named approver too', () => {
  const sibling = makeRow({ channel: makeScopeChannel({ organizationId, teamId: siblingTeamId }),
    requiredApproverUserId: ownerId })
  const where = approvalVisibilityWhere(actorCtx(ownerId, ['owner']))
  assert.equal(matchesVisibilityWhere(sibling, where), false)
  assert.equal(matchesVisibilityWhere({ ...sibling, channel: makeChannel() }, where), true)
})

test('a guest sees the approvals of their projects’ rooms and no others', () => {
  const guestTeam = { guestSetups: [{ userId: memberId }] }
  const project = makeChannel().project!
  const where = approvalVisibilityWhere(actorCtx(memberId))
  const raisedIn = (members: Array<{ userId: string }>) => makeRow({ requesterId: memberId,
    channel: makeChannel({ visibility: 'public', team: guestTeam, project: { ...project, team: guestTeam, members } }) })
  assert.equal(matchesVisibilityWhere(raisedIn([{ userId: memberId }]), where), true)
  assert.equal(matchesVisibilityWhere(raisedIn([]), where), false)
  // One raised outside a room belongs to the whole team.
  assert.equal(matchesVisibilityWhere(makeRow({ requesterId: memberId, teamId, team: guestTeam }), where), false)
})

test('a member does not see a private-channel approval they are not part of', async () => {
  const prisma = makePrisma([
    makeRow({ id: 'private', channel: makeChannel({ members: [{ userId: requesterId }] }) }),
  ])
  const result = await listApprovalRequests(prisma, actorCtx(memberId))
  assert.deepEqual(result.data, [])
})

test('a member sees an approval in a private channel they belong to', async () => {
  const prisma = makePrisma([
    makeRow({ id: 'private', channel: makeChannel({ members: [{ userId: memberId }] }) }),
  ])
  const result = await listApprovalRequests(prisma, actorCtx(memberId))
  assert.deepEqual(result.data.map((entry) => entry.id), ['private'])
})

test('a template proposal is scoped to the reader, agent and action before pagination', async () => {
  const agentId = '00000000-0000-4000-8000-000000000008'
  const todoTemplateId = '00000000-0000-4000-8000-000000000009'
  const match = {
    action: 'agent.todo_template.publish', agentId,
    context: { templateId: todoTemplateId, version: 1 }, channel: makeChannel({ visibility: 'public' }),
  }
  const prisma = makePrisma([
    ...Array.from({ length: 51 }, (_, i) => makeRow({ ...match, id: String(i), context: { templateId: 'other' } })),
    makeRow({ ...match, id: 'other-agent', agentId: requesterId }),
    makeRow({ ...match, id: 'other-action', action: 'send_email' }),
    makeRow({ ...match, id: 'pinned', requiredApproverUserId: requesterId }),
    makeRow({ ...match, id: 'sibling', channel: makeScopeChannel({ organizationId, teamId: siblingTeamId }) }),
    makeRow({ ...match, id: 'mine' }),
  ])
  for (const actor of [actorCtx(memberId), actorCtx(ownerId, ['owner'])]) {
    const result = await listApprovalRequests(prisma, actor, { agentId, todoTemplateId, limit: 1 })
    assert.deepEqual(result.data.map(row => row.id), ['mine'])
    assert.equal(result.meta.total, 1)
    assert.equal(result.meta.hasMore, false)
  }
})

test('a member sees an approval in a public channel', async () => {
  const prisma = makePrisma([
    makeRow({ id: 'public', channel: makeChannel({ visibility: 'public' }) }),
  ])
  const result = await listApprovalRequests(prisma, actorCtx(memberId))
  assert.deepEqual(result.data.map((entry) => entry.id), ['public'])
})

test('a member sees an approval they requested even without a channel', async () => {
  const prisma = makePrisma([
    makeRow({ id: 'mine', channelId: null, requesterId: memberId }),
  ])
  const result = await listApprovalRequests(prisma, actorCtx(memberId))
  assert.deepEqual(result.data.map((entry) => entry.id), ['mine'])
})

test('a channel-less approval requested by someone else stays hidden', async () => {
  const prisma = makePrisma([makeRow({ id: 'theirs', channelId: null })])
  const result = await listApprovalRequests(prisma, actorCtx(memberId))
  assert.deepEqual(result.data, [])
})

test('an owner sees a private-channel approval they are not a member of', async () => {
  const prisma = makePrisma([
    makeRow({ id: 'private', channel: makeChannel({ members: [{ userId: requesterId }] }) }),
  ])
  const result = await listApprovalRequests(prisma, actorCtx(ownerId, ['owner']))
  assert.deepEqual(result.data.map((entry) => entry.id), ['private'])
})

test('fetching an inaccessible approval by id returns null, not its reason', async () => {
  const prisma = makePrisma([
    makeRow({ id: 'private', channel: makeChannel({ members: [{ userId: requesterId }] }) }),
  ])
  assert.equal(await getApprovalRequest(prisma, 'private', actorCtx(memberId)), null)
  assert.equal(
    (await getApprovalRequest(prisma, 'private', actorCtx(ownerId, ['owner'])))?.id,
    'private',
  )
})

test('a pinned approval is hidden from channel members and owners other than its approver', async () => {
  const prisma = makePrisma([
    makeRow({
      id: 'pinned',
      channel: makeChannel({ visibility: 'public' }),
      context: { inputSummary: 'bcc: private@example.test; body: not for the channel' },
      requiredApproverUserId: requesterId,
    }),
  ])

  assert.deepEqual((await listApprovalRequests(prisma, actorCtx(memberId))).data, [])
  assert.deepEqual((await listApprovalRequests(prisma, actorCtx(ownerId, ['owner']))).data, [])
  assert.equal(await getApprovalRequest(prisma, 'pinned', actorCtx(memberId)), null)
  assert.equal(await getApprovalRequest(prisma, 'pinned', actorCtx(ownerId, ['owner'])), null)
  assert.equal(
    (await getApprovalRequest(prisma, 'pinned', actorCtx(requesterId)))?.id,
    'pinned',
  )
})

test('the pending count excludes approvals the actor cannot see', async () => {
  const prisma = makePrisma([
    makeRow({ id: 'hidden', channel: makeChannel({ members: [{ userId: requesterId }] }) }),
    makeRow({ id: 'mine', channelId: null, requesterId: memberId }),
  ])
  assert.equal(await getPendingApprovalCount(prisma, actorCtx(memberId)), 1)
  assert.equal(await getPendingApprovalCount(prisma, actorCtx(ownerId, ['owner'])), 2)
})


test('approval scope follows legacy project anchors and project-free Clients teams', async () => {
  const legacy = makeChannel()
  legacy.project!.teamId = null
  legacy.project!.teams = [{ id: teamId, ...teamWithoutGuests }]
  legacy.teamId = siblingTeamId // A channel's ambient team cannot replace its project's owning/anchor team.
  const clients = makeChannel({ projectId: null, project: null, systemChannelType: 'client_channel' })
  const prisma = makePrisma([
    makeRow({ id: 'legacy', channel: legacy, requiredApproverUserId: memberId }),
    makeRow({ id: 'clients', channel: clients, requiredApproverUserId: memberId }),
    makeRow({ id: 'sibling-clients', channel: { ...clients, teamId: siblingTeamId },
      requiredApproverUserId: memberId }),
  ])
  const visible = await listApprovalRequests(prisma, actorCtx(memberId))
  assert.deepEqual(visible.data.map(row => row.id), ['legacy', 'clients'])
  assert.equal(await getApprovalRequest(prisma, 'sibling-clients', actorCtx(memberId)), null)
  assert.equal(await getPendingApprovalCount(prisma, actorCtx(memberId)), 2)
  assert.equal(await getApprovalRequest(prisma, 'clients', actorCtx(ownerId, ['owner'])), null,
    'ordinary owner authority cannot disclose another person’s pinned Clients proposal')
})

test('approval reads deny absent selected teams and foreign organizations before the pinned audience', async () => {
  const prisma = makePrisma([
    makeRow({ id: 'team-channel', channel: makeChannel(), requiredApproverUserId: ownerId }),
    makeRow({ id: 'foreign', organizationId: 'foreign-org',
      channel: makeScopeChannel({ organizationId: 'foreign-org', teamId }), requiredApproverUserId: ownerId }),
  ])
  assert.equal(await getApprovalRequest(prisma, 'team-channel', actorCtx(ownerId, ['owner'], null)), null)
  assert.deepEqual((await listApprovalRequests(prisma, actorCtx(ownerId, ['owner'], null))).data, [])
  assert.equal(await getApprovalRequest(prisma, 'foreign', actorCtx(ownerId, ['owner'])), null)
  assert.equal(await getPendingApprovalCount(prisma, actorCtx(ownerId, ['owner'])), 1)
})

test('an approval notification in a public room stays with its named approver in the owning team', async () => {
  const row = makeRow({ requiredApproverUserId: memberId, channel: makeChannel({ visibility: 'public' }) })
  const prisma = {
    ...makePrisma([row]),
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => ({ role: 'owner', deactivatedAt: null, user: { uoaSub: null } }) },
    team: { findFirst: async () => ({ id: teamId }) },
  } as unknown as PrismaClient
  const canReceive = createRealtimeDeliveryEntitlements(prisma).canAccessApprovalEvent!
  const viewer = { approvalId: row.id, organizationId, teamId, userId: memberId }
  assert.equal(await canReceive(viewer), true)
  assert.equal(await canReceive({ ...viewer, userId: ownerId }), false)
  assert.equal(await canReceive({ ...viewer, teamId: siblingTeamId }), false)
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { groupDmKey, parseChannelId, parseOrganizationId, parseUserId, personDmKey,
  type AuthorizedActionContext, type ChannelRecord } from '@nessie/schemas'
import { HistoricalPeopleReadError, mapChannelRecord, UoaRosterRejectedError,
  type HistoricalPeopleDeps } from '@nessie/team-admin'
import { projectChannelParticipantDisplays } from '../src/services/channel-participant-display.js'
import { listChannelsForUser } from '../src/services/channels.js'

const organizationId = randomUUID()
const viewerId = randomUUID()
const otherId = randomUUID()
const channelId = randomUUID()
const bindingId = randomUUID()
const agentId = randomUUID()
const identity = { subject: 'original-viewer', organizationId: 'original-org', teamId: 'original-team', tokenVersion: 4 }
const viewer = { organizationId, userId: viewerId, uoaIdentity: identity }
const record = (input: Partial<ChannelRecord> = {}): ChannelRecord => ({ id: parseChannelId(channelId),
  organizationId: parseOrganizationId(organizationId), type: 'dm', dmUserId: parseUserId(otherId),
  label: 'Stale stored human name', personalAssistantPresences: [], ...input }) as ChannelRecord
const fake = (options: { local?: boolean; nonmember?: boolean; ownPa?: boolean } = {}): PrismaClient => ({
  channel: { findMany: async ({ where }: { where: { id: { in: string[] }; organizationId: string } }) => {
    assert.equal(where.organizationId, organizationId)
    return where.id.in.map((id) => ({ id, organizationId, type: 'dm', systemChannelType: null,
      organization: { externalOrgId: options.local ? null : identity.organizationId },
      members: (options.nonmember ? [otherId] : [viewerId, otherId]).map((userId) => ({ userId })),
      agentBindings: [{ id: bindingId, agentId, principalUserId: options.ownPa ? viewerId : otherId,
        agent: { name: 'Personal Assistant', agentKind: 'personal_assistant', avatarAttachmentId: null } }],
    }))
  } },
  user: { findMany: async ({ where, select }: {
    where: { id: { in: string[] } }; select: Record<string, boolean>
  }) => {
    if (!options.local) assert.deepEqual(Object.keys(select).sort(), ['id', 'uoaSub'])
    return where.id.in.map((id) => ({ id, uoaSub: options.local ? null : id === viewerId ? identity.subject : 'other-person',
      displayName: 'Locally owned name', avatarUrl: 'https://local.example.test/image', avatarAttachmentId: null }))
  } },
  productAccountLink: { findUnique: async () => { assert.fail('cannot borrow a latest account link') } },
}) as unknown as PrismaClient

const canonical = (otherName: string | null): HistoricalPeopleDeps => ({ readDisplay: async (input) => {
  assert.deepEqual(input.identity, identity)
  assert.equal(input.externalOrgId, identity.organizationId)
  return { id: input.subject, name: input.subject === identity.subject ? 'Viewer name' : otherName,
    deleted: false, avatar_image_url: 'https://uoa.example.test/private-image' }
} })

test('admitted channel projection deduplicates canonical people across DMs and PA presences without persisting URLs', async () => {
  const input = [record(), record({ id: parseChannelId(randomUUID()) })]
  let calls = 0
  const deps = canonical('Přejmenovaný člověk')
  const views = await projectChannelParticipantDisplays(fake(), input, viewer,
    { readDisplay: async (value) => { calls += 1; return deps.readDisplay!(value) } })
  assert.equal(calls, 2)
  assert.equal(views[0]?.label, 'Přejmenovaný člověk')
  assert.deepEqual(views[0]?.directMessageParticipants?.[1],
    { userId: otherId, displayName: 'Přejmenovaný člověk', avatarAvailable: true })
  assert.equal(views[0]?.personalAssistantPresences?.[0]?.mentionName, 'Přejmenovaný člověk – PA')
  assert.equal(JSON.stringify(views).includes('private-image'), false)
  assert.equal(input[0]?.label, 'Stale stored human name')
})

test('canonical null and target-only misses retain DM/PA IDs without copying the viewer or stored labels', async () => {
  const [view] = await projectChannelParticipantDisplays(fake(), [record()], viewer, canonical(null))
  assert.equal(view?.label, 'Direct Message')
  assert.deepEqual(view?.personalAssistantPresences?.[0], { id: bindingId, agentId, principalUserId: otherId,
    displayName: null, mentionName: null, avatarAttachmentId: undefined, isPersonalAssistant: true })
  const deps: HistoricalPeopleDeps = { readDisplay: async (input) => {
    if (input.subject === 'other-person') throw new UoaRosterRejectedError('missing target', 404)
    return { id: input.subject, name: 'Viewer name', deleted: false }
  } }
  const [missing] = await projectChannelParticipantDisplays(fake(), [record()], viewer, deps)
  assert.equal(missing?.label, 'Direct Message')
  assert.deepEqual(missing?.directMessageParticipants?.[1],
    { userId: otherId, displayName: null, avatarAvailable: false })
  const [own] = await projectChannelParticipantDisplays(fake({ ownPa: true }), [record()], viewer, canonical(null))
  assert.equal(own?.personalAssistantPresences?.[0]?.displayName, 'Personal Assistant')
})

test('DM membership and original proof precede profile reads; refusal/outage cannot become a partial success', async () => {
  const unexpected: HistoricalPeopleDeps = { readDisplay: async () => { assert.fail('display admission failed') } }
  await assert.rejects(projectChannelParticipantDisplays(fake({ nonmember: true }), [record()], viewer, unexpected),
    (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === 403)
  await assert.rejects(projectChannelParticipantDisplays(fake(), [record()],
    { ...viewer, uoaIdentity: undefined }, unexpected),
    (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === 403)
  for (const status of [403, 503] as const) {
    await assert.rejects(projectChannelParticipantDisplays(fake(), [record()], viewer,
      { readDisplay: async () => { throw new UoaRosterRejectedError('sensitive upstream detail', status) } }),
    (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === status
      && !error.message.includes('sensitive'))
  }
})

test('local no-IdP labels, images and PA identity remain locally owned', async () => {
  const [view] = await projectChannelParticipantDisplays(fake({ local: true }), [record()], viewer,
    { readDisplay: async () => { assert.fail('local people cannot call UOA') } })
  assert.equal(view?.label, 'Stale stored human name')
  assert.equal(view?.directMessageParticipants?.[1]?.displayName, 'Locally owned name')
  assert.equal(view?.directMessageParticipants?.[1]?.avatarAvailable, true)
  assert.equal(view?.personalAssistantPresences?.[0]?.displayName, 'Locally owned name – PA')
})

test('group DM labels keep canonical people and product-owned agent names', async () => {
  const [view] = await projectChannelParticipantDisplays(fake(), [record({ isGroupDm: true })],
    viewer, canonical('Člen týmu'))
  assert.equal(view?.label, 'Člen týmu, Personal Assistant')
  assert.equal(view?.directMessageParticipants?.length, 2)
})

test('the actual channel list derives group identity from its key and projects canonical or null people', async () => {
  const teamId = randomUUID()
  const projectId = randomUUID()
  const threadId = randomUUID()
  const source = {
    id: channelId, organizationId, projectId, teamId, type: 'dm', systemChannelType: null,
    dmKey: groupDmKey({ organizationId, teamId, userIds: [viewerId, otherId], agentIds: [] }),
    label: 'Copied group names', slug: null, visibility: 'private', createdAt: new Date(), updatedAt: new Date(),
    threads: [{ id: threadId, agentId: null }],
    members: [viewerId, otherId].map((userId) => ({ userId, role: 'member', muted: false })),
    organization: { externalOrgId: identity.organizationId }, agentBindings: [],
    project: { id: projectId, name: 'Project', channelRoot: false },
    team: { name: 'Team reference', externalTeamId: identity.teamId },
  }
  const userReference = fake().user
  const prisma = {
    channel: { findMany: async () => [source] },
    organization: { findUnique: async () => source.organization },
    teamMember: { findMany: async () => [] },
    user: userReference,
    $queryRaw: async () => [],
  } as unknown as PrismaClient
  const actorContext: AuthorizedActionContext = {
    actor: { actorId: viewerId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, teamId, projectId },
    actionContext: { requestId: 'dm-group-list-display', uoaIdentity: identity },
  }
  const read = (name: string | null) => listChannelsForUser(prisma, viewerId, organizationId,
    { selectedTeamId: teamId }, false, { isOrganizationAdmin: false, actorContext }, canonical(name))
  const [named] = await read('Člen týmu')
  assert.equal(named?.isGroupDm, true)
  assert.equal(named?.dmUserId, null)
  assert.equal(named?.label, 'Člen týmu')
  assert.deepEqual(named?.directMessageParticipants?.map((person) => person.userId), [viewerId, otherId])
  const [nullable] = await read(null)
  assert.equal(nullable?.isGroupDm, true)
  assert.equal(nullable?.label, 'Group')
  assert.deepEqual(nullable?.directMessageParticipants?.[1],
    { userId: otherId, displayName: null, avatarAvailable: true })
  assert.equal(source.label, 'Copied group names')
  assert.equal(nullable?.id, channelId)
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('real DM reads retain participants, copied labels and history while returning canonical null', async () => {
  const prisma = new PrismaClient()
  const fixtureId = randomUUID()
  const orgId = randomUUID()
  const localViewerId = randomUUID()
  const counterpartId = randomUUID()
  const dmId = randomUUID()
  let passed = false
  try {
    await prisma.organization.create({ data: { id: orgId, name: `dm-display-${fixtureId}`, externalOrgId: fixtureId } })
    await prisma.user.createMany({ data: [localViewerId, counterpartId].map((id) => ({ id,
      email: `${id}@test.local`, displayName: 'Copied old name', uoaSub: `subject-${id}` })) })
    const project = await prisma.project.create({ data: { organizationId: orgId, name: 'Product project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team reference' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.channel.create({ data: { id: dmId, organizationId: orgId, projectId: project.id, teamId: team.id,
      label: 'Copied old name', type: 'dm', visibility: 'private',
      dmKey: personDmKey({ organizationId: orgId, teamId: team.id, userIds: [localViewerId, counterpartId] }),
      members: { create: [localViewerId, counterpartId].map((userId) => ({ userId })) } } })
    const thread = await prisma.thread.create({ data: { channelId: dmId } })
    const message = await prisma.message.create({ data: { threadId: thread.id, userId: counterpartId,
      role: 'user', content: 'Original product history' } })
    const proof = { ...identity, subject: `subject-${localViewerId}`, organizationId: fixtureId }
    const ack = await mapChannelRecord(prisma,
      await prisma.channel.findUniqueOrThrow({ where: { id: dmId } }), localViewerId)
    assert.equal(ack.label, 'Direct Message')
    assert.equal(ack.directMessageParticipants, undefined)
    const [view] = await projectChannelParticipantDisplays(prisma,
      [record({ id: parseChannelId(dmId), organizationId: parseOrganizationId(orgId),
        dmUserId: parseUserId(counterpartId), label: 'Copied old name' })],
      { organizationId: orgId, userId: localViewerId, uoaIdentity: proof },
      { readDisplay: async (input) => {
        assert.deepEqual(input.identity, proof)
        return { id: input.subject, name: null, deleted: false }
      } })
    assert.equal(view?.label, 'Direct Message')
    assert.equal(view?.directMessageParticipants?.length, 2)
    assert.equal(view?.directMessageParticipants?.find((person) => person.userId === counterpartId)?.displayName, null)
    assert.equal((await prisma.channel.findUniqueOrThrow({ where: { id: dmId } })).label, 'Copied old name')
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).content, 'Original product history')
    passed = true
  } finally {
    try {
      if (passed) {
        await prisma.organization.delete({ where: { id: orgId } })
        await prisma.user.deleteMany({ where: { id: { in: [localViewerId, counterpartId] } } })
      } else console.warn('Failed DM display fixture retained', { fixtureId, organizationId: orgId,
        channelId: dmId, viewerId: localViewerId, counterpartId })
    } finally { await prisma.$disconnect() }
  }
})

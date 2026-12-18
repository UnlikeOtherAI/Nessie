import assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildVisibleAgentWhere, projectInTeamWhere } from '@nessie/db'
import {
  resolveDisclosureViewer,
  resolveGrantedDisclosureScopeKeys,
  resolveGrantedScopeKeysForMessages,
} from '../src/disclosure-access.js'
import { DEV_SECTION_SCOPE, viewerSatisfiesBasis } from '../src/disclosure-predicate.js'
import { buildGrantPrisma, buildPrisma } from './disclosure-access-fixture.js'

test('Dev is checked once for cited team material, never for ordinary reads or a sibling team', async () => {
  const { prisma } = buildPrisma([])
  const dev = { scopeType: DEV_SECTION_SCOPE, scopeId: 'team-1' }
  const other = { ...dev, scopeId: 'team-2' }
  const userId = 'member', organizationId = 'org-1'
  let allowed = true
  const calls: unknown[] = []
  Object.assign(prisma, {
    guestSetup: { count: async () => 0 },
    teamSectionRule: { findMany: async ({ where }: { where: unknown }) => {
      calls.push(where)
      return [{ subject: '', section: 'dev', allowed: false }, { subject: userId, section: 'dev', allowed }]
    } },
    teamMember: { findMany: () => assert.fail('UOA membership must come from the live reader') },
  })
  const liveEntitlements = { kind: 'uoa' as const, organizationId, userId, organizationRole: 'admin',
    teamIds: ['team-1', 'team-2'], teamRoles: {} }
  const read = (requiredScopes?: typeof dev[]) => resolveDisclosureViewer(prisma, organizationId, userId,
    { teamId: 'team-1', liveEntitlements, requiredScopes })
  for (const scopes of [undefined, [], [other], [{ scopeType: 'team', scopeId: 'team-1' }]]) {
    assert.equal(viewerSatisfiesBasis([dev], await read(scopes)), false)
  }
  assert.equal(calls.length, 0)
  const viewer = await read([dev, other, dev])
  assert.equal(viewerSatisfiesBasis([dev], viewer), true)
  assert.equal(viewerSatisfiesBasis([other], viewer), false)
  assert.equal(viewerSatisfiesBasis([dev, { scopeType: 'user', scopeId: 'private-owner' }], viewer), false)
  assert.deepEqual(calls, [{ teamId: 'team-1', subject: { in: ['', userId] } }])
  allowed = false
  const denied = await read([dev])
  assert.equal(viewerSatisfiesBasis([dev], denied, new Set([`${dev.scopeType}:${dev.scopeId}`])), false)
  const former = await resolveDisclosureViewer(prisma, organizationId, userId,
    { teamId: 'team-1', liveEntitlements: { ...liveEntitlements, teamIds: ['team-2'] }, requiredScopes: [dev] })
  assert.equal(viewerSatisfiesBasis([dev], former), false)
  const agent = await resolveDisclosureViewer(prisma, organizationId, null,
    { agentId: 'agent-1', teamId: 'team-1', requiredScopes: [dev] })
  assert.equal(viewerSatisfiesBasis([dev], agent), false)
  assert.equal(calls.length, 2)
})

test('resolved viewers carry agent scopes for exactly the agents they can see', async () => {
  const { agentQueries, prisma } = buildPrisma(['agent-1', 'agent-2'])

  const viewer = await resolveDisclosureViewer(prisma, 'org-1', 'user-1', { teamId: 'team-1' })

  assert.equal(viewer.kind, 'user')
  assert.deepEqual(
    viewer.kind === 'user'
      ? viewer.scopes.filter((scope) => scope.scopeType === 'agent')
      : [],
    [
      { scopeId: 'agent-1', scopeType: 'agent' },
      { scopeId: 'agent-2', scopeType: 'agent' },
    ],
  )
  assert.deepEqual(agentQueries, [{
    select: { id: true },
    where: buildVisibleAgentWhere({ organizationId: 'org-1', teamId: 'team-1', userId: 'user-1' }),
  }])
})

test('an agent-scoped reply is visible only to a viewer who can see that agent', async () => {
  const basis = [{ scopeId: 'agent-1', scopeType: 'agent' }]
  const entitled = await resolveDisclosureViewer(buildPrisma(['agent-1']).prisma, 'org-1', 'user-1', { teamId: 'team-1' })
  const unentitled = await resolveDisclosureViewer(buildPrisma([]).prisma, 'org-1', 'user-2', { teamId: 'team-1' })

  assert.equal(viewerSatisfiesBasis(basis, entitled), true)
  assert.equal(viewerSatisfiesBasis(basis, unentitled), false)
})

test('installation ownership cannot become an ordinary human agent disclosure scope', async () => {
  const { prisma } = buildPrisma(['agent-1', 'installation-agent'], { installationAgentIds: ['installation-agent'] })
  const viewer = await resolveDisclosureViewer(prisma, 'org-1', 'user-1', { teamId: 'team-1' })
  assert.equal(viewerSatisfiesBasis([{ scopeId: 'agent-1', scopeType: 'agent' }], viewer), true)
  assert.equal(viewerSatisfiesBasis([{ scopeId: 'installation-agent', scopeType: 'agent' }], viewer), false)
})

test('a human with no current membership is denied and never queries agent visibility', async () => {
  const missing = buildPrisma(['agent-1'])
  const inactive = buildPrisma(['agent-1'], { liveMembership: false })

  const withoutUser = await resolveDisclosureViewer(missing.prisma, 'org-1', null, { teamId: 'team-1' })
  const withoutMembership = await resolveDisclosureViewer(inactive.prisma, 'org-1', 'user-1', { teamId: 'team-1' })

  assert.deepEqual(withoutUser, { kind: 'autonomous' })
  assert.deepEqual(withoutMembership, { kind: 'denied' })
  assert.equal(viewerSatisfiesBasis([], withoutMembership), false)
  assert.equal(viewerSatisfiesBasis([{ scopeId: 'agent-1', scopeType: 'agent' }], withoutUser), false)
  assert.equal(missing.agentQueries.length, 0)
  assert.equal(inactive.agentQueries.length, 0)
})

test('an unknown autonomous agent is denied rather than treated as no-human automation', async () => {
  const { prisma } = buildPrisma([], { agentExists: false })

  const viewer = await resolveDisclosureViewer(prisma, 'org-1', null, { agentId: 'missing-agent', teamId: 'team-1' })

  assert.deepEqual(viewer, { kind: 'denied' })
  assert.equal(viewerSatisfiesBasis([], viewer), false)
})

test('a fresh entitlement proof is reusable only for its exact human and organization', async () => {
  const { prisma } = buildPrisma([])
  const proof = {
    kind: 'local' as const,
    organizationId: 'org-1',
    userId: 'user-1',
  }

  const accepted = await resolveDisclosureViewer(prisma, 'org-1', 'user-1', {
    liveEntitlements: proof,
    teamId: 'team-1',
  })
  const wrongUser = await resolveDisclosureViewer(prisma, 'org-1', 'user-2', {
    liveEntitlements: proof,
    teamId: 'team-1',
  })
  const wrongOrg = await resolveDisclosureViewer(prisma, 'org-2', 'user-1', {
    liveEntitlements: proof,
    teamId: 'team-1',
  })

  assert.equal(accepted.kind, 'user')
  assert.deepEqual(wrongUser, { kind: 'denied' })
  assert.deepEqual(wrongOrg, { kind: 'denied' })
})

/**
 * Both hot message reads used to resolve grants one withheld row at a time —
 * the channel page in series, the reply-panel read acknowledgement fanned out —
 * at two queries per row. The batched resolver answers a whole page in a fixed
 * two queries plus one resolution per *distinct granter*, so the cost stops
 * following the page size.
 */
const withheldPage = (count: number) =>
  Array.from({ length: count }, (_unused, index) => ({
    agentId: `agent-${index}`,
    basis: [{ scopeId: 'project-1', scopeType: 'project' }],
    messageId: `message-${index}`,
  }))

test('a page of withheld rows costs the same number of queries however long it is', async () => {
  const runPage = async (count: number) => {
    const { calls, prisma } = buildGrantPrisma()
    const granted = await resolveGrantedScopeKeysForMessages(prisma, {
      channelId: 'channel-1',
      messages: withheldPage(count),
      organizationId: 'org-1',
      viewerChannelIds: ['channel-1'],
      viewerUserId: 'user-1',
    })
    assert.equal(granted.size, count)
    return calls
  }

  const short = await runPage(1)
  const long = await runPage(25)

  assert.deepEqual(short, ['disclosureGrant', 'scopeDisclosureGrant'])
  assert.deepEqual(long, short)
})

test('mixed-destination pages still resolve grants in one bounded batch', async () => {
  const { calls, prisma } = buildGrantPrisma({
    channels: Array.from({ length: 25 }, (_unused, index) => ({
      id: `destination-${index}`,
      visibility: 'public',
    })),
  })
  const granted = await resolveGrantedScopeKeysForMessages(prisma, {
    channelId: 'unused-default',
    messages: withheldPage(25).map((message, index) => ({
      ...message,
      destinationChannelId: `destination-${index}`,
    })),
    organizationId: 'org-1',
    viewerChannelIds: [],
    viewerUserId: 'user-1',
  })

  assert.equal(granted.size, 25)
  assert.deepEqual(calls, ['channel', 'disclosureGrant', 'scopeDisclosureGrant'])
})

test('one granter is re-checked once for a page, and its grant lifts every row it covers', async () => {
  const { calls, prisma } = buildGrantPrisma({
    messageGrants: [
      { grantedByUserId: 'granter-1', messageId: 'message-0' },
      { grantedByUserId: 'granter-1', messageId: 'message-1' },
    ],
  })

  const granted = await resolveGrantedScopeKeysForMessages(prisma, {
    channelId: 'channel-1',
    messages: withheldPage(3),
    organizationId: 'org-1',
    viewerChannelIds: ['channel-1'],
    viewerUserId: 'user-1',
  })

  assert.deepEqual([...(granted.get('message-0') ?? [])], ['project:project-1'])
  assert.deepEqual([...(granted.get('message-1') ?? [])], ['project:project-1'])
  assert.deepEqual([...(granted.get('message-2') ?? [])], [])
  // The granter's live reach is resolved once, not once per grant row.
  assert.equal(calls.filter((call) => call === 'organizationMember').length, 1)
})

test('a public destination grant reaches a reader without a ChannelMember row', async () => {
  const { messageGrantQueries, prisma } = buildGrantPrisma({
    messageGrants: [{ grantedByUserId: 'granter-1', messageId: 'message-0' }],
    publicDestination: true,
  })
  const granted = await resolveGrantedScopeKeysForMessages(prisma, {
    channelId: 'channel-1',
    messages: withheldPage(1),
    organizationId: 'org-1',
    viewerChannelIds: [],
    viewerUserId: 'user-1',
  })

  assert.deepEqual([...(granted.get('message-0') ?? [])], ['project:project-1'])
  const grantQuery = messageGrantQueries[0] as { where: { AND: unknown[]; revokedAt: null } }
  assert.equal(grantQuery.where.revokedAt, null)
  assert.deepEqual(grantQuery.where.AND[1], {
    OR: [
      { audienceKind: 'user', audienceId: 'user-1' },
      { audienceKind: 'channel', audienceId: { in: ['channel-1'] } },
    ],
  })
  const expiryFilter = (grantQuery.where.AND[0] as {
    OR: [{ expiresAt: null }, { expiresAt: { gt: unknown } }]
  }).OR
  assert.deepEqual(expiryFilter[0], { expiresAt: null })
  assert.ok(expiryFilter[1].expiresAt.gt instanceof Date)
})

test('a message grant lifts only its own message, and a scope grant only its own agent', async () => {
  const { prisma } = buildGrantPrisma({
    scopeGrants: [{
      agentId: 'agent-1',
      grantedByUserId: 'granter-1',
      sourceScopeId: 'project-1',
      sourceScopeType: 'project',
    }],
  })

  const granted = await resolveGrantedScopeKeysForMessages(prisma, {
    channelId: 'channel-1',
    messages: withheldPage(2),
    organizationId: 'org-1',
    viewerChannelIds: ['channel-1'],
    viewerUserId: 'user-1',
  })

  assert.deepEqual([...(granted.get('message-0') ?? [])], [])
  assert.deepEqual([...(granted.get('message-1') ?? [])], ['project:project-1'])
})

test('the single-message resolver and the batched one answer identically', async () => {
  const grants = {
    messageGrants: [{ grantedByUserId: 'granter-1', messageId: 'message-0' }],
  }
  const single = await resolveGrantedDisclosureScopeKeys(buildGrantPrisma(grants).prisma, {
    agentId: 'agent-0',
    basis: [{ scopeId: 'project-1', scopeType: 'project' }],
    channelId: 'channel-1',
    messageId: 'message-0',
    organizationId: 'org-1',
    viewerChannelIds: ['channel-1'],
    viewerUserId: 'user-1',
  })
  const batched = await resolveGrantedScopeKeysForMessages(buildGrantPrisma(grants).prisma, {
    channelId: 'channel-1',
    messages: withheldPage(1),
    organizationId: 'org-1',
    viewerChannelIds: ['channel-1'],
    viewerUserId: 'user-1',
  })

  assert.deepEqual([...single], [...(batched.get('message-0') ?? [])])
})

test('an unrestricted page and an autonomous viewer never query grants at all', async () => {
  const unrestricted = buildGrantPrisma()
  const autonomous = buildGrantPrisma()

  await resolveGrantedScopeKeysForMessages(unrestricted.prisma, {
    channelId: 'channel-1',
    messages: [{ agentId: null, basis: [], messageId: 'message-0' }],
    organizationId: 'org-1',
    viewerChannelIds: ['channel-1'],
    viewerUserId: 'user-1',
  })
  await resolveGrantedScopeKeysForMessages(autonomous.prisma, {
    channelId: 'channel-1',
    messages: withheldPage(4),
    organizationId: 'org-1',
    viewerChannelIds: [],
    viewerUserId: null,
  })

  assert.deepEqual(unrestricted.calls, [])
  assert.deepEqual(autonomous.calls, [])
})


const privateLineage = [{ sourceAuthorUserId: 'author-1', sourceChannelId: 'private-channel' }]
const privateBasis = [{ scopeId: 'private-channel', scopeType: 'channel' }]

// Requester authority (docs/standards/disclosure-boundaries/requester-authority.md):
// a message grant lifts private lineage while its granter can read the
// conversation it came from, whoever wrote there.
test('a message grant over private lineage needs a granter who reads that conversation now', async () => {
  const input = {
    agentId: 'agent-1',
    basis: privateBasis,
    channelId: 'destination-channel',
    disclosureSources: privateLineage,
    messageId: 'message-1',
    organizationId: 'org-1',
    viewerChannelIds: ['destination-channel'],
    viewerUserId: 'viewer-1',
  }
  const grantBy = (grantedByUserId: string, channelMembers?: Record<string, string[]>) =>
    resolveGrantedDisclosureScopeKeys(buildGrantPrisma({
      messageGrants: [{ grantedByUserId, messageId: 'message-1' }],
      ...(channelMembers ? { channelMembers } : {}),
    }).prisma, input)

  assert.deepEqual([...await grantBy('author-1')], ['channel:private-channel'])
  assert.deepEqual([...await grantBy('other-member')], ['channel:private-channel'],
    'another member of the conversation shares it as its author would')
  assert.deepEqual([...await grantBy('outsider', { outsider: ['channel-1'] })], [],
    'a granter who never could read the conversation never lifts it')

  // A granter who leaves the conversation stops lifting it on the next read.
  const rooms: Record<string, string[]> = { leaver: ['channel-1', 'private-channel'] }
  const { prisma } = buildGrantPrisma({
    channelMembers: rooms, messageGrants: [{ grantedByUserId: 'leaver', messageId: 'message-1' }],
  })
  assert.deepEqual([...await resolveGrantedDisclosureScopeKeys(prisma, input)], ['channel:private-channel'])
  rooms.leaver = ['channel-1']
  assert.deepEqual([...await resolveGrantedDisclosureScopeKeys(prisma, input)], [])
})

test('a multi-author or unknown-author conversation is lifted by a granter who reads it', async () => {
  const input = {
    agentId: 'agent-1',
    basis: privateBasis,
    channelId: 'destination-channel',
    disclosureSources: [
      { sourceAuthorUserId: 'author-1', sourceChannelId: 'private-channel' },
      { sourceAuthorUserId: 'author-2', sourceChannelId: 'private-channel' },
      { sourceAuthorUserId: null, sourceChannelId: 'private-channel' },
    ],
    messageId: 'message-1',
    organizationId: 'org-1',
    viewerChannelIds: ['destination-channel'],
    viewerUserId: 'viewer-1',
  }
  const granted = await resolveGrantedDisclosureScopeKeys(buildGrantPrisma({
    messageGrants: [{ grantedByUserId: 'author-2', messageId: 'message-1' }],
  }).prisma, input)
  assert.deepEqual([...granted], ['channel:private-channel'])
})

test('the granter must read a conversation of the lineage even when the basis does not name it', async () => {
  // The reply was posted into the conversation it came from, so its basis
  // names only the project; the lineage still names the conversation.
  const input = {
    agentId: 'agent-1',
    basis: [{ scopeId: 'project-1', scopeType: 'project' }],
    channelId: 'destination-channel',
    disclosureSources: [{ sourceAuthorUserId: 'author-1', sourceChannelId: 'private-channel' }],
    messageId: 'message-1',
    organizationId: 'org-1',
    viewerChannelIds: ['destination-channel'],
    viewerUserId: 'viewer-1',
  }
  const grantBy = (rooms: string[]) => resolveGrantedDisclosureScopeKeys(buildGrantPrisma({
    channelMembers: { granter: rooms }, messageGrants: [{ grantedByUserId: 'granter', messageId: 'message-1' }],
  }).prisma, input)
  assert.deepEqual([...await grantBy(['channel-1', 'private-channel'])], ['project:project-1'])
  assert.deepEqual([...await grantBy(['channel-1'])], [])
})

test('standing scope grants never lift private conversation lineage', async () => {
  const { prisma } = buildGrantPrisma({
    scopeGrants: [{
      agentId: 'agent-1',
      grantedByUserId: 'author-1',
      sourceScopeId: 'private-channel',
      sourceScopeType: 'channel',
    }],
  })
  const granted = await resolveGrantedDisclosureScopeKeys(prisma, {
    agentId: 'agent-1',
    basis: privateBasis,
    channelId: 'destination-channel',
    disclosureSources: privateLineage,
    messageId: 'message-1',
    organizationId: 'org-1',
    viewerChannelIds: ['destination-channel'],
    viewerUserId: 'viewer-1',
  })

  assert.deepEqual([...granted], [])
})

test('unattributed legacy non-public channel bases fail closed while public bases keep grants', async () => {
  const grants = {
    messageGrants: [{ grantedByUserId: 'granter-1', messageId: 'message-1' }],
    scopeGrants: [{
      agentId: 'agent-1',
      grantedByUserId: 'granter-1',
      sourceScopeId: 'private-channel',
      sourceScopeType: 'channel',
    }],
    channels: [
      { id: 'private-channel', visibility: 'private' },
      { id: 'private-channel-2', visibility: 'private' },
      { id: 'public-channel', visibility: 'public' },
    ],
  }
  const legacyPrivate = await resolveGrantedDisclosureScopeKeys(buildGrantPrisma(grants).prisma, {
    agentId: 'agent-1',
    basis: privateBasis,
    channelId: 'destination-channel',
    messageId: 'message-1',
    organizationId: 'org-1',
    viewerChannelIds: ['destination-channel'],
    viewerUserId: 'viewer-1',
  })
  const publicMessage = await resolveGrantedDisclosureScopeKeys(buildGrantPrisma({
    ...grants,
    messageGrants: [{ grantedByUserId: 'granter-1', messageId: 'message-2' }],
  }).prisma, {
    agentId: null,
    basis: [{ scopeId: 'public-channel', scopeType: 'channel' }],
    channelId: 'destination-channel',
    messageId: 'message-2',
    organizationId: 'org-1',
    viewerChannelIds: ['destination-channel'],
    viewerUserId: 'viewer-1',
  })

  assert.deepEqual([...legacyPrivate], [])
  assert.deepEqual([...publicMessage], ['channel:public-channel'])
})

test('private-lineage policy agrees for batched and single grant reads', async () => {
  const grants = {
    messageGrants: [{ grantedByUserId: 'author-1', messageId: 'message-1' }],
  }
  const single = await resolveGrantedDisclosureScopeKeys(buildGrantPrisma(grants).prisma, {
    agentId: 'agent-1',
    basis: privateBasis,
    channelId: 'destination-channel',
    disclosureSources: privateLineage,
    messageId: 'message-1',
    organizationId: 'org-1',
    viewerChannelIds: ['destination-channel'],
    viewerUserId: 'viewer-1',
  })
  const batched = await resolveGrantedScopeKeysForMessages(buildGrantPrisma(grants).prisma, {
    channelId: 'destination-channel',
    messages: [{
      agentId: 'agent-1',
      basis: privateBasis,
      disclosureSources: privateLineage,
      messageId: 'message-1',
    }],
    organizationId: 'org-1',
    viewerChannelIds: ['destination-channel'],
    viewerUserId: 'viewer-1',
  })

  assert.deepEqual([...single], [...(batched.get('message-1') ?? [])])
})


test('a partial private-lineage backfill cannot authorize an uncovered private basis', async () => {
  const granted = await resolveGrantedDisclosureScopeKeys(buildGrantPrisma({
    channels: [
      { id: 'private-channel', visibility: 'private' },
      { id: 'private-channel-2', visibility: 'private' },
    ],
    messageGrants: [{ grantedByUserId: 'author-1', messageId: 'message-1' }],
  }).prisma, {
    agentId: 'agent-1',
    basis: [
      { scopeId: 'private-channel', scopeType: 'channel' },
      { scopeId: 'private-channel-2', scopeType: 'channel' },
    ],
    channelId: 'destination-channel',
    disclosureSources: privateLineage,
    messageId: 'message-1',
    organizationId: 'org-1',
    viewerChannelIds: ['destination-channel'],
    viewerUserId: 'viewer-1',
  })

  assert.deepEqual([...granted], [])
})


test('autonomous disclosure uses live bound projects, never the configured project as a grant', async () => {
  let live = true
  let query: unknown
  const { prisma } = buildPrisma([])
  prisma.agent.findFirst = (async () => ({ id: 'agent-1', teamId: 'team-1',
    projectId: 'unbound-project', bindings: [] })) as typeof prisma.agent.findFirst
  prisma.project.findMany = (async (args: unknown) => {
    query = args
    return live ? [{ id: 'bound-project' }] : []
  }) as typeof prisma.project.findMany
  const viewer = await resolveDisclosureViewer(prisma, 'org-1', null, { agentId: 'agent-1', teamId: 'team-1' })
  assert.equal(viewerSatisfiesBasis([{ scopeType: 'project', scopeId: 'bound-project' }], viewer), true)
  assert.equal(viewerSatisfiesBasis([{ scopeType: 'project', scopeId: 'unbound-project' }], viewer), false)
  assert.deepEqual(query, { where: { organizationId: 'org-1', deletedAt: null,
    channels: { some: { deletedAt: null, archivedAt: null, agentBindings: { some: { agentId: 'agent-1' } } } },
    AND: [projectInTeamWhere('team-1', null)] }, select: { id: true } })
  live = false
  const revoked = await resolveDisclosureViewer(prisma, 'org-1', null, { agentId: 'agent-1', teamId: 'team-1' })
  assert.equal(viewerSatisfiesBasis([{ scopeType: 'project', scopeId: 'bound-project' }], revoked), false)
})

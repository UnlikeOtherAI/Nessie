import assert from 'node:assert/strict'
import { test } from 'node:test'

import { resolveGrantedDisclosureScopeKeys, resolveGrantedScopeKeysForMessages,
  type DisclosureAccessPrisma } from '../src/disclosure-access.js'
import { disclosureIds, installDisclosureUnitDirectory,
  originalDisclosureFixture } from './helpers/disclosure-unit-fixture.js'

installDisclosureUnitDirectory()

/**
 * Both hot message reads used to resolve grants one withheld row at a time —
 * the channel page in series, the reply-panel read acknowledgement fanned out —
 * at two queries per row. The batched resolver answers a whole page in a fixed
 * two queries plus one resolution per *distinct granter*, so the cost stops
 * following the page size.
 */
const buildGrantPrisma = (input: {
  messageGrants?: Array<{ grantedByUserId: string; messageId: string }>
  scopeGrants?: Array<{
    agentId: string
    grantedByUserId: string
    sourceScopeId: string
    sourceScopeType: string
  }>
  channels?: Array<{ id: string; visibility: string }>
  publicDestination?: boolean
} = {}) => {
  const calls: string[] = []
  const messageGrantQueries: unknown[] = []
  const prisma = {
    agent: { findMany: async () => [] },
    channel: {
      findMany: async () => {
        calls.push('channel')
        return input.channels ?? (input.publicDestination ? [{ id: 'channel-1', visibility: 'public' }] : [])
      },
    },
    channelMember: { findMany: async () => { calls.push('channelMember'); return [{ channelId: 'channel-1' }, { channelId: 'private-channel' }, { channelId: 'public-channel' }] } },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    disclosureGrant: {
      findMany: async (args: unknown) => {
        calls.push('disclosureGrant')
        messageGrantQueries.push(args)
        return input.messageGrants ?? []
      },
    },
    organizationMember: {
      findFirst: async () => { calls.push('organizationMember'); return { id: 'membership-1' } },
    },
    // Every granter here is a live member of the project the basis names, so a
    // grant they made genuinely lifts it.
    projectMember: {
      findMany: async () => { calls.push('projectMember'); return [{ projectId: 'project-1' }] },
    },
    productAccountLink: { findUnique: async () => null },
    scopeDisclosureGrant: {
      findMany: async () => { calls.push('scopeDisclosureGrant'); return input.scopeGrants ?? [] },
    },
    teamMember: { findMany: async () => { calls.push('teamMember'); return [] } },
    team: { findMany: async () => [] },
  } as unknown as DisclosureAccessPrisma
  return { calls, messageGrantQueries, prisma }
}

const withheldPage = (count: number) =>
  Array.from({ length: count }, (_unused, index) => ({
    agentId: `agent-${index}`,
    basis: [{ scopeId: 'project-1', scopeType: 'project' }],
    messageId: `message-${index}`,
  }))

test('a page of withheld rows costs the same number of queries however long it is', async () => {
  const original = await originalDisclosureFixture()
  const runPage = async (count: number) => {
    const { calls, prisma } = buildGrantPrisma()
    const granted = await original.run(() => resolveGrantedScopeKeysForMessages(prisma, {
      channelId: 'channel-1',
      messages: withheldPage(count),
      organizationId: disclosureIds.organization,
      viewerChannelIds: ['channel-1'],
      viewerUserId: disclosureIds.reader,
    }))
    assert.equal(granted.size, count)
    return calls
  }

  const short = await runPage(1)
  const long = await runPage(25)

  assert.deepEqual(short, ['disclosureGrant', 'scopeDisclosureGrant'])
  assert.deepEqual(long, short)
})

test('mixed-destination pages still resolve grants in one bounded batch', async () => {
  const original = await originalDisclosureFixture()
  const { calls, prisma } = buildGrantPrisma({
    channels: Array.from({ length: 25 }, (_unused, index) => ({
      id: `destination-${index}`,
      visibility: 'public',
    })),
  })
  const granted = await original.run(() => resolveGrantedScopeKeysForMessages(prisma, {
    channelId: 'unused-default',
    messages: withheldPage(25).map((message, index) => ({
      ...message,
      destinationChannelId: `destination-${index}`,
    })),
    organizationId: disclosureIds.organization,
    viewerChannelIds: [],
    viewerUserId: disclosureIds.reader,
  }))

  assert.equal(granted.size, 25)
  assert.deepEqual(calls, ['channel', 'disclosureGrant', 'scopeDisclosureGrant'])
})

test('one granter is re-checked once for a page, and its grant lifts every row it covers', async () => {
  const original = await originalDisclosureFixture()
  const { calls, prisma } = buildGrantPrisma({
    messageGrants: [
      { grantedByUserId: disclosureIds.granter, messageId: 'message-0' },
      { grantedByUserId: disclosureIds.granter, messageId: 'message-1' },
    ],
  })

  const granted = await original.run(() => resolveGrantedScopeKeysForMessages(prisma, {
    channelId: 'channel-1',
    messages: withheldPage(3),
    organizationId: disclosureIds.organization,
    viewerChannelIds: ['channel-1'],
    viewerUserId: disclosureIds.reader,
  }))

  assert.deepEqual([...(granted.get('message-0') ?? [])], ['project:project-1'])
  assert.deepEqual([...(granted.get('message-1') ?? [])], ['project:project-1'])
  assert.deepEqual([...(granted.get('message-2') ?? [])], [])
  // The granter's live reach is resolved once, not once per grant row.
  assert.equal(calls.filter((call) => call === 'projectMember').length, 1)
  assert.equal(calls.filter((call) => call === 'organizationMember').length, 0)
})

test('a public destination grant reaches a reader without a ChannelMember row', async () => {
  const original = await originalDisclosureFixture()
  const { messageGrantQueries, prisma } = buildGrantPrisma({
    messageGrants: [{ grantedByUserId: disclosureIds.granter, messageId: 'message-0' }],
    publicDestination: true,
  })
  const granted = await original.run(() => resolveGrantedScopeKeysForMessages(prisma, {
    channelId: 'channel-1',
    messages: withheldPage(1),
    organizationId: disclosureIds.organization,
    viewerChannelIds: [],
    viewerUserId: disclosureIds.reader,
  }))

  assert.deepEqual([...(granted.get('message-0') ?? [])], ['project:project-1'])
  const grantQuery = messageGrantQueries[0] as { where: { AND: unknown[]; revokedAt: null } }
  assert.equal(grantQuery.where.revokedAt, null)
  assert.deepEqual(grantQuery.where.AND[1], {
    OR: [
      { audienceKind: 'user', audienceId: disclosureIds.reader },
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
  const original = await originalDisclosureFixture()
  const { prisma } = buildGrantPrisma({
    scopeGrants: [{
      agentId: 'agent-1',
      grantedByUserId: disclosureIds.granter,
      sourceScopeId: 'project-1',
      sourceScopeType: 'project',
    }],
  })

  const granted = await original.run(() => resolveGrantedScopeKeysForMessages(prisma, {
    channelId: 'channel-1',
    messages: withheldPage(2),
    organizationId: disclosureIds.organization,
    viewerChannelIds: ['channel-1'],
    viewerUserId: disclosureIds.reader,
  }))

  assert.deepEqual([...(granted.get('message-0') ?? [])], [])
  assert.deepEqual([...(granted.get('message-1') ?? [])], ['project:project-1'])
})

test('the single-message resolver and the batched one answer identically', async () => {
  const original = await originalDisclosureFixture()
  const grants = {
    messageGrants: [{ grantedByUserId: disclosureIds.granter, messageId: 'message-0' }],
  }
  const single = await original.run(() => resolveGrantedDisclosureScopeKeys(buildGrantPrisma(grants).prisma, {
    agentId: 'agent-0',
    basis: [{ scopeId: 'project-1', scopeType: 'project' }],
    channelId: 'channel-1',
    messageId: 'message-0',
    organizationId: disclosureIds.organization,
    viewerChannelIds: ['channel-1'],
    viewerUserId: disclosureIds.reader,
  }))
  const batched = await original.run(() => resolveGrantedScopeKeysForMessages(buildGrantPrisma(grants).prisma, {
    channelId: 'channel-1',
    messages: withheldPage(1),
    organizationId: disclosureIds.organization,
    viewerChannelIds: ['channel-1'],
    viewerUserId: disclosureIds.reader,
  }))

  assert.deepEqual([...single], [...(batched.get('message-0') ?? [])])
})

test('an unrestricted page and an autonomous viewer never query grants at all', async () => {
  const original = await originalDisclosureFixture()
  const unrestricted = buildGrantPrisma()
  const autonomous = buildGrantPrisma()

  await original.run(() => resolveGrantedScopeKeysForMessages(unrestricted.prisma, {
    channelId: 'channel-1',
    messages: [{ agentId: null, basis: [], messageId: 'message-0' }],
    organizationId: disclosureIds.organization,
    viewerChannelIds: ['channel-1'],
    viewerUserId: disclosureIds.reader,
  }))
  await original.run(() => resolveGrantedScopeKeysForMessages(autonomous.prisma, {
    channelId: 'channel-1',
    messages: withheldPage(4),
    organizationId: disclosureIds.organization,
    viewerChannelIds: [],
    viewerUserId: null,
  }))

  assert.deepEqual(unrestricted.calls, [])
  assert.deepEqual(autonomous.calls, [])
})


const privateLineage = [{ sourceAuthorUserId: disclosureIds.author, sourceChannelId: 'private-channel' }]
const privateBasis = [{ scopeId: 'private-channel', scopeType: 'channel' }]

test('a message grant over private lineage needs the sole original author', async () => {
  const original = await originalDisclosureFixture()
  const input = {
    agentId: 'agent-1',
    basis: privateBasis,
    channelId: 'destination-channel',
    disclosureSources: privateLineage,
    messageId: 'message-1',
    organizationId: disclosureIds.organization,
    viewerChannelIds: ['destination-channel'],
    viewerUserId: disclosureIds.reader,
  }
  const authorGrant = await original.run(() => resolveGrantedDisclosureScopeKeys(buildGrantPrisma({
    messageGrants: [{ grantedByUserId: disclosureIds.author, messageId: 'message-1' }],
  }).prisma, input))
  const otherGrant = await original.run(() => resolveGrantedDisclosureScopeKeys(buildGrantPrisma({
    messageGrants: [{ grantedByUserId: disclosureIds.otherAuthor, messageId: 'message-1' }],
  }).prisma, input))

  assert.deepEqual([...authorGrant], ['channel:private-channel'])
  assert.deepEqual([...otherGrant], [])
})

test('standing scope grants never lift private conversation lineage', async () => {
  const original = await originalDisclosureFixture()
  const { prisma } = buildGrantPrisma({
    scopeGrants: [{
      agentId: 'agent-1',
      grantedByUserId: disclosureIds.author,
      sourceScopeId: 'private-channel',
      sourceScopeType: 'channel',
    }],
  })
  const granted = await original.run(() => resolveGrantedDisclosureScopeKeys(prisma, {
    agentId: 'agent-1',
    basis: privateBasis,
    channelId: 'destination-channel',
    disclosureSources: privateLineage,
    messageId: 'message-1',
    organizationId: disclosureIds.organization,
    viewerChannelIds: ['destination-channel'],
    viewerUserId: disclosureIds.reader,
  }))

  assert.deepEqual([...granted], [])
})

test('unattributed legacy non-public channel bases fail closed while public bases keep grants', async () => {
  const original = await originalDisclosureFixture()
  const grants = {
    messageGrants: [{ grantedByUserId: disclosureIds.granter, messageId: 'message-1' }],
    scopeGrants: [{
      agentId: 'agent-1',
      grantedByUserId: disclosureIds.granter,
      sourceScopeId: 'private-channel',
      sourceScopeType: 'channel',
    }],
    channels: [
      { id: 'private-channel', visibility: 'private' },
      { id: 'private-channel-2', visibility: 'private' },
      { id: 'public-channel', visibility: 'public' },
    ],
  }
  const legacyPrivate = await original.run(() => resolveGrantedDisclosureScopeKeys(buildGrantPrisma(grants).prisma, {
    agentId: 'agent-1',
    basis: privateBasis,
    channelId: 'destination-channel',
    messageId: 'message-1',
    organizationId: disclosureIds.organization,
    viewerChannelIds: ['destination-channel'],
    viewerUserId: disclosureIds.reader,
  }))
  const publicMessage = await original.run(() => resolveGrantedDisclosureScopeKeys(buildGrantPrisma({
    ...grants,
    messageGrants: [{ grantedByUserId: disclosureIds.granter, messageId: 'message-2' }],
  }).prisma, {
    agentId: null,
    basis: [{ scopeId: 'public-channel', scopeType: 'channel' }],
    channelId: 'destination-channel',
    messageId: 'message-2',
    organizationId: disclosureIds.organization,
    viewerChannelIds: ['destination-channel'],
    viewerUserId: disclosureIds.reader,
  }))

  assert.deepEqual([...legacyPrivate], [])
  assert.deepEqual([...publicMessage], ['channel:public-channel'])
})

test('private-lineage policy agrees for batched and single grant reads', async () => {
  const original = await originalDisclosureFixture()
  const grants = {
    messageGrants: [{ grantedByUserId: disclosureIds.author, messageId: 'message-1' }],
  }
  const single = await original.run(() => resolveGrantedDisclosureScopeKeys(buildGrantPrisma(grants).prisma, {
    agentId: 'agent-1',
    basis: privateBasis,
    channelId: 'destination-channel',
    disclosureSources: privateLineage,
    messageId: 'message-1',
    organizationId: disclosureIds.organization,
    viewerChannelIds: ['destination-channel'],
    viewerUserId: disclosureIds.reader,
  }))
  const batched = await original.run(() => resolveGrantedScopeKeysForMessages(buildGrantPrisma(grants).prisma, {
    channelId: 'destination-channel',
    messages: [{
      agentId: 'agent-1',
      basis: privateBasis,
      disclosureSources: privateLineage,
      messageId: 'message-1',
    }],
    organizationId: disclosureIds.organization,
    viewerChannelIds: ['destination-channel'],
    viewerUserId: disclosureIds.reader,
  }))

  assert.deepEqual([...single], [...(batched.get('message-1') ?? [])])
})


test('a partial private-lineage backfill cannot authorize an uncovered private basis', async () => {
  const original = await originalDisclosureFixture()
  const granted = await original.run(() => resolveGrantedDisclosureScopeKeys(buildGrantPrisma({
    channels: [
      { id: 'private-channel', visibility: 'private' },
      { id: 'private-channel-2', visibility: 'private' },
    ],
    messageGrants: [{ grantedByUserId: disclosureIds.author, messageId: 'message-1' }],
  }).prisma, {
    agentId: 'agent-1',
    basis: [
      { scopeId: 'private-channel', scopeType: 'channel' },
      { scopeId: 'private-channel-2', scopeType: 'channel' },
    ],
    channelId: 'destination-channel',
    disclosureSources: privateLineage,
    messageId: 'message-1',
    organizationId: disclosureIds.organization,
    viewerChannelIds: ['destination-channel'],
    viewerUserId: disclosureIds.reader,
  }))

  assert.deepEqual([...granted], [])
})

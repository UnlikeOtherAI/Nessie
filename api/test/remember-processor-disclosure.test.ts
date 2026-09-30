import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { mayProcessRememberSource } from '../../packages/memory/src/remember-processor-disclosure.js'

// The helper's only database responsibility is checking the source channel's
// current structural audience. Signed transport/replay and cohort tests use PG.
test('private own-browser processing requires complete own-human lineage and a single-human channel', async () => {
  let members = [{ userId: 'me' }]
  let channelTeam = 'team'
  const prisma = { channel: { findFirst: async () => ({ visibility: 'private', teamId: channelTeam, members }) } } as unknown as PrismaClient
  const source = { kind: 'tool_call' as const, id: 'tool', rootId: 'tool', revision: 'hash', epoch: 0 }
  const content = { source, content: 'redacted tool observation', channelId: 'channel', teamId: 'team',
    publicChannel: false, humanAuthorId: null, basis: [{ scopeType: 'user' as const, scopeId: 'me' }] }
  const viewer = { userId: 'me', organizationId: 'org', teamId: 'team' }
  assert.equal(await mayProcessRememberSource(prisma, content, viewer), false)
  const own = { ...content, disclosureSources: [{ sourceAuthorUserId: 'me', sourceChannelId: 'channel' }] }
  assert.equal(await mayProcessRememberSource(prisma, own, viewer), true)
  assert.equal(await mayProcessRememberSource(prisma, { ...own, teamId: 'sibling-team' }, viewer), false)
  channelTeam = 'sibling-team'
  assert.equal(await mayProcessRememberSource(prisma, own, viewer), false)
  channelTeam = 'team'
  assert.equal(await mayProcessRememberSource(prisma, { ...own,
    disclosureSources: [{ sourceAuthorUserId: null, sourceChannelId: 'channel' }] }, viewer), false)
  assert.equal(await mayProcessRememberSource(prisma, { ...own,
    disclosureSources: [{ sourceAuthorUserId: 'other', sourceChannelId: 'channel' }] }, viewer), false)
  members = [{ userId: 'me' }, { userId: 'other' }]
  assert.equal(await mayProcessRememberSource(prisma, own, viewer), false)
  assert.equal(await mayProcessRememberSource(prisma, { ...own, publicChannel: true,
    basis: [{ scopeType: 'user', scopeId: 'other' }] }, viewer), false)
  assert.equal(await mayProcessRememberSource(prisma, { ...own, humanAuthorId: 'me',
    basis: [{ scopeType: 'channel', scopeId: 'multi-person-channel' }] }, viewer), false)
})

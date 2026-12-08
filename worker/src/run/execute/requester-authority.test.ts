import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import { createConsumedSourceSink, type ConsumedSourceSink } from './disclosure-basis.js'
import { liveRequesterOf, resolveWriteRelease } from './requester-authority.js'

/*
 * Who a write may act for (docs/standards/disclosure-boundaries/requester-authority.md).
 * The reach decision itself reads the store and is
 * proven against Postgres (worker/test/db/requester-authority.test.ts); these
 * are the structural facts that decide whether anybody is asking at all.
 */

const ORG = '11111111-1111-4111-8111-111111111111'
const TEAM = '22222222-2222-4222-8222-222222222222'
const ALICE = '33333333-3333-4333-8333-333333333333'
const BOB = '44444444-4444-4444-8444-444444444444'
const AGENT = '55555555-5555-4555-8555-555555555555'
const MESSAGE = '66666666-6666-4666-8666-666666666666'
const DM = '77777777-7777-4777-8777-777777777777'

const actor = (actorId: string, actorType: 'user' | 'agent' = 'user', purpose?: string): AuthorizedActionContext => ({
  actor: { actorType, actorId, roles: ['member'] },
  tenant: { organizationId: parseOrganizationId(ORG), teamId: parseTeamId(TEAM) },
  actionContext: { requestId: 'request', ...(purpose ? { purpose } : {}) },
}) as AuthorizedActionContext

const asking = (userId: string | null, read: (sink: ConsumedSourceSink) => void = () => undefined) => {
  const sources = createConsumedSourceSink()
  read(sources)
  if (userId) sources.openRequestedReads({ userId, messageId: MESSAGE, scopeKeys: new Set() })
  return sources
}

test('only the person whose own turn is open, acting as themself for no platform purpose, is asking', () => {
  assert.deepEqual(liveRequesterOf(asking(ALICE), actor(ALICE)), { userId: ALICE, messageId: MESSAGE })
  assert.equal(liveRequesterOf(asking(null), actor(ALICE)), null, 'a schedule or trigger opens no turn')
  assert.equal(liveRequesterOf(asking(ALICE), actor(BOB)), null, 'somebody else pressed it')
  assert.equal(liveRequesterOf(asking(ALICE), actor(AGENT, 'agent')), null, 'the agent acts as itself')
  assert.equal(liveRequesterOf(asking(ALICE), actor(ALICE, 'user', 'channel.policy')), null,
    'a channel-policy replay is the platform\'s, not the person\'s')
})

const release = (sources: ConsumedSourceSink, input: { actorContext?: AuthorizedActionContext
  releasesPrivateConversations?: boolean; admission?: HumanAuthorityAdmission } = {}) => resolveWriteRelease({
  prisma: {} as PrismaClient, actorContext: input.actorContext ?? actor(ALICE), sources,
  destination: { organizationId: ORG, teamId: TEAM },
  releasesPrivateConversations: input.releasesPrivateConversations ?? true,
  ...(input.admission ? { humanAuthorityAdmission: input.admission } : {}),
})

test('the team\'s own material needs nobody; anything else needs somebody asking who is still entitled', async () => {
  const teamOnly = asking(null, sink => {
    sink.add({ scopeType: 'organization', scopeId: ORG })
    sink.add({ scopeType: 'team', scopeId: TEAM })
  })
  assert.deepEqual(await release(teamOnly), { kind: 'team_common' })

  const alicesRecords = (sink: ConsumedSourceSink) => sink.add({ scopeType: 'user', scopeId: ALICE })
  assert.deepEqual(await release(asking(null, alicesRecords)), { kind: 'refused', reason: 'no_live_requester',
    scopes: [{ scopeType: 'user', scopeId: ALICE }], requesterUserId: null })

  const revoked = Object.assign(async () => ({ status: 'denied' as const, interactionRequired: false }),
    { prepare: async () => { throw new Error('unused') }, consume: async () => { throw new Error('unused') } })
  assert.deepEqual(await release(asking(ALICE, alicesRecords), { admission: revoked as never }), {
    kind: 'refused', reason: 'requester_unavailable', scopes: [{ scopeType: 'user', scopeId: ALICE }],
    requesterUserId: ALICE })

  const ownAssistant = asking(null, sink => {
    sink.add({ scopeType: 'channel', scopeId: DM })
    sink.addPrivateConversationSource({ sourceAuthorUserId: BOB, sourceChannelId: DM })
  })
  assert.deepEqual(await release(ownAssistant, { releasesPrivateConversations: false }), { kind: 'team_common' },
    'the Personal Assistant\'s own conversation stays its owner\'s')
  assert.equal((await release(ownAssistant)).kind, 'refused', 'a shared agent\'s needs somebody asking')
})

test('into a room, the team\'s material needs nobody and a private source needs somebody asking', async () => {
  const ROOM = '88888888-8888-4888-8888-888888888888'
  const toRoom = (sources: ConsumedSourceSink) => resolveWriteRelease({
    prisma: {} as PrismaClient, actorContext: actor(ALICE), sources,
    destination: { organizationId: ORG, teamId: TEAM, channelId: ROOM }, releasesPrivateConversations: true,
  })
  assert.deepEqual(await toRoom(asking(ALICE, sink => sink.add({ scopeType: 'team', scopeId: TEAM }))),
    { kind: 'team_common' }, 'nothing to share: the post is the room\'s anyway')
  const ownWords = (sink: ConsumedSourceSink) => {
    sink.add({ scopeType: 'channel', scopeId: DM })
    sink.addPrivateConversationSource({ sourceAuthorUserId: ALICE, sourceChannelId: DM })
  }
  assert.deepEqual(await toRoom(asking(null, ownWords)), { kind: 'refused', reason: 'no_live_requester',
    scopes: [{ scopeType: 'channel', scopeId: DM }], requesterUserId: null },
  'her own words, but a schedule is posting them: nobody is asking')
})

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  computeReplyBasis,
  disclosureDestinationOf,
  soleReaderOfChannel,
} from '../src/disclosure-reply-basis.js'

const ORG = '00000000-0000-4000-8000-000000000001'
const OWNER = '00000000-0000-4000-8000-0000000000aa'
const OTHER = '00000000-0000-4000-8000-0000000000bb'

const paDm = (overrides: Partial<Parameters<typeof soleReaderOfChannel>[0]> = {}) => ({
  dmKey: `pa:${ORG}:${OWNER}`,
  members: [{ userId: OWNER }],
  organizationId: ORG,
  systemChannelType: 'personal_assistant',
  ...overrides,
})

const user = (scopeId: string) => ({ scopeId, scopeType: 'user' })

test('a person\'s own Personal Assistant DM has that person as its sole reader', () => {
  assert.equal(soleReaderOfChannel(paDm()), OWNER)
})

test('a global agent\'s home DM has its owner as its sole reader', () => {
  assert.equal(soleReaderOfChannel({
    dmKey: `gagent:agent-designer:${ORG}:${OWNER}`,
    members: [{ userId: OWNER }],
    organizationId: ORG,
    systemChannelType: 'system_agent',
  }), OWNER)
})

test('a DM that has gained a second member keeps every restriction', () => {
  assert.equal(soleReaderOfChannel(paDm({ members: [{ userId: OWNER }, { userId: OTHER }] })), null)
})

test('the key and the membership must name the same person', () => {
  assert.equal(soleReaderOfChannel(paDm({ members: [{ userId: OTHER }] })), null)
  assert.equal(soleReaderOfChannel(paDm({ members: [] })), null)
})

test('a key naming another organisation, or of the wrong shape, proves nothing', () => {
  assert.equal(soleReaderOfChannel(paDm({ dmKey: `pa:other-org:${OWNER}` })), null)
  assert.equal(soleReaderOfChannel(paDm({ dmKey: `pa:${OWNER}` })), null)
  assert.equal(soleReaderOfChannel(paDm({ dmKey: `gagent:slug:${ORG}:${OWNER}` })), null)
  assert.equal(soleReaderOfChannel(paDm({ dmKey: null })), null)
})

test('only a delegated system DM can have a sole reader', () => {
  // A private room or an ordinary DM with one member today can gain a second
  // one tomorrow, so its single member proves nothing about its audience.
  for (const systemChannelType of [null, 'external_agent', 'agent_email']) {
    assert.equal(soleReaderOfChannel(paDm({ systemChannelType })), null, String(systemChannelType))
  }
  assert.equal(soleReaderOfChannel({
    dmKey: `agent:${ORG}:${OWNER}:agent-1`,
    members: [{ userId: OWNER }],
    organizationId: ORG,
    systemChannelType: null,
  }), null)
})

test('the sole reader\'s own user scope restricts nothing in their DM', () => {
  const destination = disclosureDestinationOf({
    ...paDm(),
    id: 'pa-channel',
    projectId: 'project-1',
    teamId: 'team-1',
  })
  assert.equal(destination.soleReaderUserId, OWNER)
  assert.deepEqual(computeReplyBasis([user(OWNER)], destination, []), [])
})

test('everything else the sole reader was shown still restricts their DM', () => {
  const destination = disclosureDestinationOf({
    ...paDm(),
    id: 'pa-channel',
    projectId: 'project-1',
    teamId: 'team-1',
  })
  // Another person's scope, and the owner's private rooms: a room they may
  // leave later must still withhold what was built from it.
  const consumed = [user(OTHER), { scopeId: 'private-room', scopeType: 'channel' }]
  assert.deepEqual(computeReplyBasis([user(OWNER), ...consumed], destination, []), consumed)
})

test('the sole reader\'s teams restrict nothing in their DM', () => {
  // The DeepCRM case: a team connector's answer, read as the owner, in the
  // owner's own assistant DM, which sits on another team's chain.
  const destination = {
    ...disclosureDestinationOf({ ...paDm(), id: 'pa-channel', projectId: 'project-1', teamId: 'team-1' }),
    soleReaderTeamIds: ['crm-team', 'other-team'],
  }
  const crmTeam = { scopeId: 'crm-team', scopeType: 'team' }
  assert.deepEqual(computeReplyBasis([crmTeam, user(OWNER)], destination, []), [])
  // A team they are not in still restricts.
  const foreignTeam = { scopeId: 'foreign-team', scopeType: 'team' }
  assert.deepEqual(computeReplyBasis([crmTeam, foreignTeam], destination, []), [foreignTeam])
})

test('one member\'s teams imply nothing in a room without a sole reader', () => {
  const crmTeam = { scopeId: 'crm-team', scopeType: 'team' }
  const shared = {
    channelId: 'room',
    organizationId: ORG,
    projectId: 'project-1',
    soleReaderTeamIds: ['crm-team'],
    soleReaderUserId: null,
    teamId: 'team-1',
  }
  assert.deepEqual(computeReplyBasis([crmTeam], shared, []), [crmTeam])
})

test('a destination without a sole reader keeps the user scope', () => {
  const shared = { channelId: 'room', organizationId: ORG, projectId: 'project-1', teamId: 'team-1' }
  assert.deepEqual(computeReplyBasis([user(OWNER)], shared, []), [user(OWNER)])
  assert.deepEqual(
    computeReplyBasis([user(OWNER)], { ...shared, soleReaderUserId: null }, []),
    [user(OWNER)],
  )
})

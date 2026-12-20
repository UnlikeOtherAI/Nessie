import assert from 'node:assert/strict'
import test from 'node:test'

import {
  externalAgentHomeKey,
  externalAgentHomeKeyStem,
  externalAgentProductSlugOf,
  globalAgentHomeKey,
  groupDmKey,
  isPrivateAgentHomeKey,
  legacySelfDmKey,
  parseGroupDmKey,
  parsePrivateAgentHomeKey,
  parseSharedAgentDmKey,
  parseSystemHomeKey,
  personalAssistantHomeKey,
  personDmKey,
  personDmParticipantIds,
  privateAgentHomeKey,
  sharedAgentDmKey,
} from '../system-home-keys.js'
import { isGroupDmKey } from '../group-dm.js'

const ORG = '11111111-1111-4111-8111-111111111111'
const TEAM = '22222222-2222-4222-8222-222222222222'
const ME = '33333333-3333-4333-8333-333333333333'
const YOU = '44444444-4444-4444-8444-444444444444'
const AGENT = '55555555-5555-4555-8555-555555555555'

test('every home and DM key names its team, and the system homes read back', () => {
  const assistant = personalAssistantHomeKey({ organizationId: ORG, teamId: TEAM, userId: ME })
  assert.equal(assistant, `pa:${ORG}:${ME}:${TEAM}`)
  assert.deepEqual(parseSystemHomeKey(assistant), {
    kind: 'personal_assistant', organizationId: ORG, teamId: TEAM, userId: ME,
  })
  const designer = globalAgentHomeKey({ organizationId: ORG, slug: 'agent-designer', teamId: TEAM, userId: ME })
  // The owner stays segment 4: the database's membership trigger reads it there.
  assert.equal(designer.split(':')[3], ME)
  assert.deepEqual(parseSystemHomeKey(designer), {
    kind: 'global_agent', organizationId: ORG, slug: 'agent-designer', teamId: TEAM, userId: ME,
  })
  assert.equal(parseSystemHomeKey(`pa:${ORG}:${ME}`), null, 'the team-less shape is no home')
  assert.equal(sharedAgentDmKey({ agentId: AGENT, organizationId: ORG, teamId: TEAM, userId: ME }),
    `${ORG}:${TEAM}:${ME}:agent:${AGENT}`)
})

test('a private agent’s home is recognised before it is read as two people', () => {
  const home = privateAgentHomeKey({ agentId: AGENT, organizationId: ORG, ownerUserId: ME })
  assert.equal(isPrivateAgentHomeKey(home), true)
  assert.deepEqual(parsePrivateAgentHomeKey(home), { agentId: AGENT, organizationId: ORG, ownerUserId: ME })
  assert.equal(parsePrivateAgentHomeKey(`${home}:extra`), null)
  assert.equal(parsePrivateAgentHomeKey(null), null)

  const pair = personDmKey({ organizationId: ORG, teamId: TEAM, userIds: [YOU, ME] })
  assert.equal(isPrivateAgentHomeKey(pair), false)
  assert.deepEqual(personDmParticipantIds(pair), [ME, YOU].sort())
  const self = personDmKey({ organizationId: ORG, teamId: TEAM, userIds: [ME, ME] })
  assert.deepEqual(personDmParticipantIds(self), [ME, ME])
  assert.equal(personDmParticipantIds(legacySelfDmKey({ organizationId: ORG, teamId: TEAM, userId: ME })), null)

  const group = groupDmKey({ agentIds: [AGENT], organizationId: ORG, teamId: TEAM, userIds: [ME, YOU] })
  assert.equal(isGroupDmKey(group), true)
  assert.equal(isGroupDmKey(pair), false)
  assert.equal(personDmParticipantIds(group), null)
  assert.deepEqual(parseGroupDmKey(group), {
    agentIds: [AGENT],
    organizationId: ORG,
    teamId: TEAM,
    userIds: [ME, YOU].sort(),
  })
  assert.deepEqual(
    parseGroupDmKey(groupDmKey({ agentIds: [], organizationId: ORG, teamId: TEAM, userIds: [ME, YOU] })),
    { agentIds: [], organizationId: ORG, teamId: TEAM, userIds: [ME, YOU].sort() },
  )
  assert.deepEqual(parseGroupDmKey(`${ORG}:${TEAM}:group:${ME}:${YOU}`), {
    agentIds: [],
    organizationId: ORG,
    teamId: TEAM,
    userIds: [ME, YOU],
  })
  assert.equal(parseGroupDmKey(pair), null)
  assert.equal(parseGroupDmKey(home), null)
  assert.equal(parseGroupDmKey(null), null)
})

test('an external-agent DM names its SSO team on the stem every shape shares', () => {
  const parts = { organizationId: ORG, productSlug: 'deepsignal', userId: ME }
  const stem = externalAgentHomeKeyStem(parts)
  const key = externalAgentHomeKey({ ...parts, externalTeamId: 'uoa-team' })
  assert.equal(key, `extagent:deepsignal:${ORG}:${ME}:uoa-team`)
  assert.ok(key.startsWith(stem))
  assert.equal(externalAgentProductSlugOf(key), 'deepsignal')
  assert.equal(externalAgentProductSlugOf(stem), 'deepsignal', 'the legacy team-less shape too')
  assert.equal(externalAgentProductSlugOf(`pa:${ORG}:${ME}:${TEAM}`), null)
  assert.equal(externalAgentProductSlugOf(null), null)
})

test('a shared-agent DM key reads back into its one person and agent', () => {
  const key = sharedAgentDmKey({ agentId: AGENT, organizationId: ORG, teamId: TEAM, userId: ME })
  assert.deepEqual(parseSharedAgentDmKey(key), { agentId: AGENT, organizationId: ORG, teamId: TEAM, userId: ME })
  assert.equal(parseSharedAgentDmKey(`${key}:extra`), null)
  const home = privateAgentHomeKey({ agentId: AGENT, organizationId: ORG, ownerUserId: ME })
  assert.equal(parseSharedAgentDmKey(home), null)
  assert.equal(parseSharedAgentDmKey(personDmKey({ organizationId: ORG, teamId: TEAM, userIds: [ME, YOU] })), null)
  assert.equal(parseSharedAgentDmKey(
    groupDmKey({ agentIds: [AGENT], organizationId: ORG, teamId: TEAM, userIds: [ME, YOU] })), null)
  assert.equal(parseSharedAgentDmKey(null), null)
})

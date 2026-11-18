import assert from 'node:assert/strict'
import test from 'node:test'

import type { AgentRecord, UserRecord } from '../src/lib/api-client'
import {
  buildRecipientOptions,
  onlyChatsOneToOne,
  selectAddressableAgents,
  startsOneToOneOnly,
} from '../src/lib/channel-compose-recipients.js'

const agent = (overrides: Partial<AgentRecord>): AgentRecord =>
  ({
    agentKind: 'shared',
    id: overrides.id ?? 'agent-1',
    name: 'Agent',
    role: 'assistant',
    systemManaged: false,
    visibility: 'team',
    ...overrides,
  }) as AgentRecord

const designer = agent({
  dmAddressable: true,
  id: 'designer',
  name: 'Agent Designer',
  role: 'agent designer',
  systemManaged: true,
  systemSlug: 'agent-designer',
})
const personalAssistant = agent({
  agentKind: 'personal_assistant',
  dmAddressable: true,
  id: 'pa',
  name: 'Personal Assistant',
  role: 'assistant',
  systemManaged: true,
})
const ordinary = agent({ id: 'ordinary', name: 'Ops Bot', role: 'operations' })

const options = (agents: AgentRecord[], query: string, users: UserRecord[] = []) =>
  buildRecipientOptions({
    agents,
    limit: 8,
    query,
    selectedKeys: new Set<string>(),
    users,
  })

test('a member can address a global agent and the Personal Assistant', () => {
  const selected = selectAddressableAgents(
    [ordinary, designer, personalAssistant],
    { isAdmin: false },
  )
  assert.deepEqual(selected.map((entry) => entry.id), ['designer', 'pa'])
})

test('ordinary agents take organisation admin standing, matching the route', () => {
  // Owner-or-admin, not owner-only: `POST /api/channels/conversations` takes
  // `requireOrgAdmin` when the body names agents, and an admin seeing no shared
  // agents at all was one of the three symptoms the visibility change fixed.
  const asAdmin = selectAddressableAgents([ordinary, designer], { isAdmin: true })
  assert.deepEqual(asAdmin.map((entry) => entry.id), ['ordinary', 'designer'])

  // And an ordinary member still gets only what resolves to a home DM.
  const asMember = selectAddressableAgents([ordinary, designer], { isAdmin: false })
  assert.deepEqual(asMember.map((entry) => entry.id), ['designer'])
})

test('a member can address their own private agent, which opens its home', () => {
  // The server lists a private agent only to its owner and marks it
  // `dmAddressable`, because `POST /api/channels/conversations` resolves it to
  // the owner-only home DM at member level. It used to need admin standing
  // here and then failed on the server anyway, binding it into a new DM.
  const own = agent({ dmAddressable: true, id: 'pirate', name: 'Pirate', visibility: 'private' })
  assert.deepEqual(
    selectAddressableAgents([ordinary, own], { isAdmin: false }).map((entry) => entry.id),
    ['pirate'],
  )
  assert.equal(options([own], 'pir')[0]?.category, 'private agent')
})

test('a member can address a team agent whose members may start a chat, on its own', () => {
  // The server marks it `dmAddressable` and lists it to every member of its
  // team (a supervised member only when it is on their list); the route opens
  // the member's own conversation with it. Placing it beside other people
  // stays an admin's act, so only an admin may name it with others.
  const helper = agent({ dmAddressable: true, id: 'digit', membersMayStartChat: true, name: 'Digit',
    visibility: 'team' })
  assert.deepEqual(
    selectAddressableAgents([ordinary, helper], { isAdmin: false }).map((entry) => entry.id),
    ['digit'],
  )
  assert.equal(onlyChatsOneToOne(helper), false)
  assert.equal(startsOneToOneOnly(helper, { isAdmin: true }), false)
  assert.equal(startsOneToOneOnly(helper, { isAdmin: false }), true)
  assert.equal(onlyChatsOneToOne(designer), true)
  assert.equal(onlyChatsOneToOne(agent({ id: 'pirate', name: 'Pirate', visibility: 'private' })), true)
})

test('a system agent with no per-person home is not offered', () => {
  // No `dmAddressable`: the server did not claim it resolves to a home DM, so
  // the picker must not offer an option the route would refuse.
  const homeless = agent({ id: 'homeless', name: 'Homeless', systemManaged: true })
  assert.deepEqual(
    selectAddressableAgents([homeless], { isAdmin: true }).map((entry) => entry.id),
    [],
  )
})

test('the Agent Designer is found by what a person types', () => {
  const agents = selectAddressableAgents([designer, personalAssistant], { isAdmin: false })
  for (const query of ['agent', 'des', 'Designer', 'DESIGN']) {
    const labels = options(agents, query).map((entry) => entry.label)
    assert.ok(
      labels.includes('Agent Designer'),
      `typing "${query}" surfaces the Agent Designer`,
    )
  }
  assert.deepEqual(
    options(agents, 'personal').map((entry) => entry.label),
    ['Personal Assistant'],
  )
})

test('an empty query lists everyone addressable', () => {
  const user = {
    displayName: 'Ondrej',
    email: 'ondrej@test.local',
    id: 'user-1',
  } as UserRecord
  const listed = options(
    selectAddressableAgents([designer], { isAdmin: false }),
    '',
    [user],
  )
  assert.deepEqual(listed.map((entry) => entry.kind), ['user', 'agent'])
  assert.deepEqual(listed.map((entry) => entry.detail), ['ondrej@test.local', 'agent designer'])
  assert.deepEqual(listed.map((entry) => entry.category), ['person', 'shared agent'])
})

test('same-named agents are distinguished by visibility', () => {
  const teamAgent = agent({
    id: 'team-summary',
    name: 'Web summary',
    role: 'website summarizer',
    visibility: 'team',
  })
  const privateAgent = agent({
    id: 'private-summary',
    name: 'Web summary',
    role: 'website summarizer',
    visibility: 'private',
  })

  const listed = options([teamAgent, privateAgent], '')
  assert.deepEqual(listed.map((entry) => entry.category), ['shared agent', 'private agent'])
  assert.deepEqual(listed.map((entry) => entry.agentVisibility), ['team', 'private'])
  assert.deepEqual(
    options([teamAgent, privateAgent], 'private').map((entry) => entry.id),
    ['private-summary'],
  )
})

test('the reader is offered as themselves, marked, and found by their own name', () => {
  const me = { displayName: 'Ondrej Rafaj', email: 'me@example.test', id: 'me' } as UserRecord
  const colleague = { displayName: 'Jakub', email: 'jakub@example.test', id: 'jakub' } as UserRecord
  const listed = buildRecipientOptions({
    agents: [],
    limit: 8,
    query: 'ondrej',
    selectedKeys: new Set<string>(),
    self: { label: 'Ondrej Rafaj (you)', userId: 'me' },
    users: [me, colleague],
  })
  assert.deepEqual(listed.map((entry) => [entry.id, entry.label]), [['me', 'Ondrej Rafaj (you)']])
  // The avatar keeps the plain name, so its initials stay the person's.
  assert.equal(listed[0]?.user?.displayName, 'Ondrej Rafaj')
})

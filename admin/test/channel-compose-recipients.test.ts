import assert from 'node:assert/strict'
import test from 'node:test'

import type { TFunction } from 'i18next'

import { agentDisplayName, agentDisplayRole } from '../src/components/shared/agent-display-name.js'
import type { AgentRecord, UserRecord } from '../src/lib/api-client'
import {
  buildRecipientOptions,
  selectAddressableAgents,
  type DescribeAgent,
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
  name: 'Head of HR',
  role: 'hiring and agent setup',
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

// The address book names an agent as the rest of the app does: a built-in by
// its product name and role in the reader's language, an authored one as written.
const roleLabels: Record<string, string> = {
  'identity.blueprints.agentDesigner': 'Vedoucí HR',
  'identity.roles.agentDesigner': 'Najímá a nastavuje agenty',
}
const describeAgent: DescribeAgent = (agent) => {
  const t = ((key: string) => roleLabels[key] ?? key) as unknown as TFunction<'agents'>
  return { detail: agentDisplayRole(agent, t), label: agentDisplayName(agent, t) }
}
const englishAgent: DescribeAgent = (agent) => ({ detail: agent.role ?? '', label: agent.name })

const options = (agents: AgentRecord[], query: string, users: UserRecord[] = []) =>
  buildRecipientOptions({
    agents,
    describeAgent: englishAgent,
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

test('a system agent with no per-person home is not offered', () => {
  // No `dmAddressable`: the server did not claim it resolves to a home DM, so
  // the picker must not offer an option the route would refuse.
  const homeless = agent({ id: 'homeless', name: 'Homeless', systemManaged: true })
  assert.deepEqual(
    selectAddressableAgents([homeless], { isAdmin: true }).map((entry) => entry.id),
    [],
  )
})

test('the Head of HR is found by what a person types', () => {
  const agents = selectAddressableAgents([designer, personalAssistant], { isAdmin: false })
  for (const query of ['head', 'HR', 'hr', 'HEAD OF']) {
    const labels = options(agents, query).map((entry) => entry.label)
    assert.ok(
      labels.includes('Head of HR'),
      `typing "${query}" surfaces the Head of HR`,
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
  assert.deepEqual(listed.map((entry) => entry.detail), ['ondrej@test.local', 'hiring and agent setup'])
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
    describeAgent: englishAgent,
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

test('a built-in agent is offered and found by its name in the reader\'s language', () => {
  const agents = selectAddressableAgents([designer, ordinary], { isAdmin: false })
  const czech = (query: string) => buildRecipientOptions({
    agents, describeAgent, limit: 8, query, selectedKeys: new Set<string>(), users: [],
  })
  assert.deepEqual(czech('').map((entry) => [entry.label, entry.detail]),
    [['Vedoucí HR', 'Najímá a nastavuje agenty']])
  assert.deepEqual(czech('vedoucí').map((entry) => entry.id), ['designer'])
  // The server's stored English name is not what a Czech reader searches by.
  assert.deepEqual(czech('head of').map((entry) => entry.id), [])
})

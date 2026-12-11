import assert from 'node:assert/strict'
import test from 'node:test'

import { globalAgentHomeKey } from '@nessie/schemas'
import { AGENT_DESIGNER_SLUG } from '@nessie/team-admin'

import { createConsumedSourceSink } from './disclosure-basis.js'
import {
  admitRememberedThoughtLineage,
  buildMemoryContext,
  buildMemoryToolsBlock,
  readsRoomHistoryAsRoom,
  recallLineageGate,
  retainThoughtsWithLineage,
  requiresMemoryDestinationContainment,
  requiresProjectWriteRecallContainment,
  thoughtLineageScopes,
  thoughtLineagePrivateSources,
  thoughtWithinReach,
} from './memory.js'
import { MEMORY_ENTRY_CHARS, memorySectionBudgetTokens, packMemorySection, thoughtFloorFor } from './memory-budget.js'
import { MAX_STANDING_FACTS } from './standing-facts.js'

/** The team a home is in: every home key names one. */
const HOME_TEAM = '77777777-7777-4777-8777-777777777777'

const ORG = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'

test('a PA in a shared channel is memory-contained while its PA DM is not', () => {
  assert.equal(
    requiresMemoryDestinationContainment({
      agentKind: 'personal_assistant',
      organizationId: ORG,
      systemChannelType: null,
    }),
    true,
  )
  assert.equal(
    requiresMemoryDestinationContainment({
      agentKind: 'personal_assistant',
      organizationId: ORG,
      systemChannelType: 'personal_assistant',
    }),
    false,
  )
})

test('a global agent in its own home DM is exempt, and contained everywhere else', () => {
  const home = {
    agentKind: 'shared' as const,
    dmKey: globalAgentHomeKey({
      organizationId: ORG,
      slug: AGENT_DESIGNER_SLUG,
      teamId: HOME_TEAM,
      userId: USER,
    }),
    organizationId: ORG,
    systemChannelType: 'system_agent',
    systemSlug: AGENT_DESIGNER_SLUG,
  }
  assert.equal(requiresMemoryDestinationContainment(home), false)

  // Same agent, ordinary channel: contained like any shared-room destination.
  assert.equal(
    requiresMemoryDestinationContainment({
      ...home,
      dmKey: null,
      systemChannelType: null,
    }),
    true,
  )

  // Another organisation's home key never satisfies this organisation's prefix.
  assert.equal(
    requiresMemoryDestinationContainment({
      ...home,
      organizationId: '33333333-3333-4333-8333-333333333333',
    }),
    true,
  )
})

test('an ordinary shared agent is contained even in a system_agent DM', () => {
  assert.equal(
    requiresMemoryDestinationContainment({
      agentKind: 'shared',
      dmKey: globalAgentHomeKey({
        organizationId: ORG,
        slug: AGENT_DESIGNER_SLUG,
        teamId: HOME_TEAM,
        userId: USER,
      }),
      organizationId: ORG,
      systemChannelType: 'system_agent',
      systemSlug: null,
    }),
    true,
  )
})

test('remembered private thoughts retain B and preserve a legacy unknown source', async () => {
  const sink = createConsumedSourceSink()
  await admitRememberedThoughtLineage(
    {
      channel: {
        findMany: async () => [{ id: 'private-channel', visibility: 'private' }],
      },
    } as never,
    sink,
    [
      {
        audienceId: 'private-channel',
        audienceType: 'channel',
        sources: [{ sourceAuthorUserId: USER, sourceChannelId: 'private-channel' }],
        thoughtId: 'remembered-with-author',
      },
      {
        audienceId: 'private-channel',
        audienceType: 'channel',
        sources: [],
        thoughtId: 'legacy-without-author',
      },
    ],
  )

  assert.deepEqual(sink.privateConversationSources(), [
    { sourceAuthorUserId: USER, sourceChannelId: 'private-channel' },
    { sourceAuthorUserId: null, sourceChannelId: 'private-channel' },
  ])
})

test('a recalled thought without complete durable lineage is excluded from model context', () => {
  const recalled = [
    { id: 'retained' },
    { id: 'deleted-after-search' },
    { id: 'legacy-without-audience' },
  ]
  const retained = retainThoughtsWithLineage(recalled, [{
    audienceId: 'private-channel',
    audienceType: 'channel',
    sources: [],
    thoughtId: 'retained',
  }, {
    audienceId: null,
    audienceType: null,
    sources: [],
    thoughtId: 'legacy-without-audience',
  }])

  assert.deepEqual(retained, [{ id: 'retained' }])
})

test('a re-filed thought stays in reach only of the person it was learned with', () => {
  const refiled = { audienceId: USER, audienceType: 'user', sources: [], thoughtId: 'gone-source' }
  const ownReach = { audienceIds: [ORG, USER], audienceTypes: ['organization', 'user'] }
  const roomReach = { audienceIds: [ORG, 'room'], audienceTypes: ['organization', 'channel'] }
  assert.equal(thoughtWithinReach(refiled, ownReach), true)
  assert.equal(thoughtWithinReach(refiled, roomReach), false)
  assert.equal(thoughtWithinReach({ ...refiled, audienceId: 'someone-else' }, ownReach), false)
  // Nobody it was learned with: nobody's.
  assert.equal(thoughtWithinReach({ ...refiled, audienceId: null, audienceType: null }, ownReach), false)
})

// F16: a contained run lent a project write recalls under the narrower
// project-write floor.
const projectChannelRun = {
  agentKind: 'shared' as const,
  dmKey: null,
  organizationId: ORG,
  systemChannelType: null,
  systemSlug: null,
}

test('project-write recall containment needs a contained run and a lent write', () => {
  assert.equal(requiresProjectWriteRecallContainment(projectChannelRun, true), true)
  assert.equal(requiresProjectWriteRecallContainment(projectChannelRun, false), false)
  // A delegate in its own home is not contained, so its recall is untouched.
  assert.equal(requiresProjectWriteRecallContainment({
    ...projectChannelRun,
    dmKey: globalAgentHomeKey({ organizationId: ORG, slug: AGENT_DESIGNER_SLUG, teamId: HOME_TEAM, userId: USER }),
    systemChannelType: 'system_agent',
    systemSlug: AGENT_DESIGNER_SLUG,
  }, true), false)
})

test('a thought\'s lineage scopes are its audience plus every private conversation it came from', () => {
  assert.deepEqual(thoughtLineageScopes({
    audienceId: ORG,
    audienceType: 'organization',
    sources: [{ sourceAuthorUserId: USER, sourceChannelId: 'dm-1' }],
    thoughtId: 'thought-1',
  }), [
    { scopeId: ORG, scopeType: 'organization' },
    { scopeId: 'dm-1', scopeType: 'channel' },
  ])
  assert.deepEqual(thoughtLineageScopes({
    audienceId: null,
    audienceType: null,
    sources: [],
    thoughtId: 'legacy',
  }), [])
})

// A scheduled joke in a public room recalled its owner's DM with the agent and
// was withheld from everyone else there. Recall may not be what restricts a
// contained run's reply; what the room already implies is still recalled.
const PROJECT = '44444444-4444-4444-8444-444444444444'
const TEAM = '55555555-5555-4555-8555-555555555555'
const ROOM = '66666666-6666-4666-8666-666666666666'
const AGENT = '77777777-7777-4777-8777-777777777777'
const DM = '88888888-8888-4888-8888-888888888888'

const roomRun = (sink = createConsumedSourceSink()) => ({
  boundAgentIds: [AGENT],
  channel: { id: ROOM, organizationId: ORG, projectId: PROJECT, teamId: TEAM },
  consumedSources: sink,
  emailMailboxId: null,
})

test('a contained room recalls only what the whole room may read', () => {
  const gate = recallLineageGate(projectChannelRun, roomRun() as never, false)
  assert.ok(gate)
  for (const implied of [
    { scopeId: ORG, scopeType: 'organization' },
    { scopeId: PROJECT, scopeType: 'project' },
    { scopeId: TEAM, scopeType: 'team' },
    { scopeId: ROOM, scopeType: 'channel' },
    { scopeId: AGENT, scopeType: 'agent' },
  ]) assert.equal(gate([implied]), true, `${implied.scopeType} is implied by the room`)
  assert.equal(gate([]), true)
  // The owner's DM with the agent is theirs alone.
  assert.equal(gate([{ scopeId: ORG, scopeType: 'organization' }, { scopeId: DM, scopeType: 'channel' }]), false)
  assert.equal(gate([{ scopeId: USER, scopeType: 'user' }]), false)

  // Rule 3: holding some of a private conversation already — a live
  // requester's restricted post in the window — is no licence to recall more
  // of it unasked.
  const holding = createConsumedSourceSink()
  holding.addPrivateConversationSource({ sourceAuthorUserId: USER, sourceChannelId: DM })
  const heldGate = recallLineageGate(projectChannelRun, roomRun(holding) as never, false)
  assert.equal(heldGate?.([{ scopeId: DM, scopeType: 'channel' }]), false)
})

test('a lent project write keeps its narrower floor, and a delegate home judges nothing', () => {
  const gate = recallLineageGate(projectChannelRun, roomRun() as never, true)
  assert.equal(gate?.([{ scopeId: PROJECT, scopeType: 'project' }]), true)
  // The room's own channel is implied for a reply, never for a board write.
  assert.equal(gate?.([{ scopeId: ROOM, scopeType: 'channel' }]), false)

  const home = {
    ...projectChannelRun,
    dmKey: globalAgentHomeKey({ organizationId: ORG, slug: AGENT_DESIGNER_SLUG, teamId: HOME_TEAM, userId: USER }),
    systemChannelType: 'system_agent',
    systemSlug: AGENT_DESIGNER_SLUG,
  }
  assert.equal(recallLineageGate(home, roomRun() as never, false), null)
})

test('private checklist recall judges full owner/home lineage', () => {
  const privateTodoScope = { principalUserId: USER, homeChannelId: DM, agentId: 'agent', coreAgentId: 'blueprint' }
  const gate = recallLineageGate(projectChannelRun, roomRun() as never, false, { privateTodoScope })
  assert.ok(gate)
  const ownSource = { sourceChannelId: DM, sourceAuthorUserId: USER }
  assert.equal(gate([{ scopeType: 'user', scopeId: USER }]), true)
  assert.equal(gate([{ scopeType: 'channel', scopeId: DM }], [ownSource]), true)
  assert.equal(gate([{ scopeType: 'agent', scopeId: 'agent' }, { scopeType: 'agent', scopeId: 'blueprint' }]), true)
  for (const foreign of [
    { scopeType: 'channel', scopeId: ROOM }, { scopeType: 'project', scopeId: PROJECT },
    { scopeType: 'user', scopeId: 'another-owner' }, { scopeType: 'organization', scopeId: ORG },
    { scopeType: 'agent', scopeId: 'another-agent' },
  ]) assert.equal(gate([foreign], [ownSource]), false)
  for (const sourceAuthorUserId of [null, 'another-owner']) {
    assert.equal(gate([{ scopeType: 'channel', scopeId: DM }], [{ ...ownSource, sourceAuthorUserId }]), false)
  }
  const legacy = { audienceId: DM, audienceType: 'channel' as const, sources: [], thoughtId: 'legacy' }
  assert.equal(gate(thoughtLineageScopes(legacy), thoughtLineagePrivateSources(legacy, privateTodoScope)), false)
  assert.deepEqual(thoughtLineagePrivateSources({ ...legacy, sources: [ownSource] }, privateTodoScope), [ownSource])
})

test('a run no person is live in reads its room as the room does', () => {
  // A schedule, event trigger or channel policy acting on a saved authority.
  assert.equal(readsRoomHistoryAsRoom(projectChannelRun, false), true)
  // A live requester continues their own conversation, restricted or not.
  assert.equal(readsRoomHistoryAsRoom(projectChannelRun, true), false)
  // A delegate in its own home is that person's estate.
  assert.equal(readsRoomHistoryAsRoom({
    agentKind: 'personal_assistant',
    organizationId: ORG,
    systemChannelType: 'personal_assistant',
  }, false), false)
})

test('memory guidance names only the memory tools the run holds', () => {
  assert.equal(buildMemoryToolsBlock({ hasSave: false, hasSearch: false }), null)
  const both = buildMemoryToolsBlock({ hasSave: true, hasSearch: true }) ?? ''
  assert.match(both, /memory_search/)
  assert.match(both, /memory_save/)
  assert.doesNotMatch(both, /memory_read/)
  assert.doesNotMatch(buildMemoryToolsBlock({ hasSave: false, hasSearch: true }) ?? '', /memory_save/)
  assert.doesNotMatch(buildMemoryToolsBlock({ hasSave: true, hasSearch: false }) ?? '', /memory_search/)
})

test('recall guidance covers missing index matches and lets self-contained requests proceed without a search', () => {
  const guidance = buildMemoryToolsBlock({ hasSave: false, hasSearch: true, hasRead: true })!
  assert.match(guidance, /established procedure/u)
  assert.match(guidance, /shortlist, not a complete inventory/u)
  assert.match(guidance, /Do not wait for the person to mention memory/u)
  assert.match(guidance, /memory_search calls together in one turn/u)
  assert.match(guidance, /limit 3 each/u)
  assert.match(guidance, /Skip recall when the request is self-contained/u)
  assert.match(guidance, /shows only the opening of a saved procedure/u)
  assert.match(guidance, /memory_read with its cited ID/u)
  assert.match(guidance, /Read the procedure before applying it/u)
  assert.doesNotMatch(guidance, /memory_save/u)
})

test('the memory budget is one of three tiers by model window', () => {
  assert.equal(memorySectionBudgetTokens(8_192), 240)
  assert.equal(memorySectionBudgetTokens(32_768), 240)
  assert.equal(memorySectionBudgetTokens(65_536), 480)
  assert.equal(memorySectionBudgetTokens(98_304), 480)
  assert.equal(memorySectionBudgetTokens(200_000), 900)
  assert.equal(memorySectionBudgetTokens(null), 900, 'an unknown window is the default 100k window')
})

test('recalled thoughts render capped at 220 characters and measure per section', () => {
  const rendered = buildMemoryContext({ memories: [
    { content: 'y'.repeat(400), id: 'thought-1', similarity: 0.7 },
    { content: 'Short and whole.', id: 'thought-2', similarity: 0.6 },
  ] })
  const lines = rendered.text?.split('\n') ?? []
  assert.equal(lines[0], 'Relevant long-term memories:')
  assert.equal(lines[1], `1. ${'y'.repeat(MEMORY_ENTRY_CHARS - ' [memory thought-1]'.length - 3)}... [memory thought-1]`)
  assert.equal(lines[2], '2. Short and whole. [memory thought-2]')
  assert.deepEqual(Object.keys(rendered.sections), ['memory_thoughts'])
  assert.equal(buildMemoryContext({ memories: [] }).text, null)
})

test('a citation can use spare section space to preserve a short fact in either prompt format', () => {
  const id = 'fd39bd7d-6859-4a77-b9b1-14891654e021'
  const reference = `[memory ${id}]`
  const text = 'a'.repeat(175) + ' until Friday'
  const memories = [{ id, content: text, similarity: 1 }]
  const input = { cards: [], learned: [], procedures: [], thoughts: [{ id, reference, text }] }
  const compact = buildMemoryContext({ memories })
  const originalTokens = compact.sections.memory_thoughts!
  const tight = packMemorySection({ ...input, budgetTokens: originalTokens })
  assert.equal(tight.text, compact.text)
  const roomy = packMemorySection({ ...input, budgetTokens: 240 })
  const rendered = buildMemoryContext({ memories, selected: roomy.selected })
  assert.ok(rendered.text?.includes(text + ' ' + reference))
  assert.ok(rendered.blocks[0]?.text.includes(text + ' ' + reference))
  assert.equal(rendered.text, roomy.text)
  assert.ok(roomy.tokens > originalTokens)
  assert.equal(packMemorySection({ ...roomy.selected, budgetTokens: originalTokens }).text, tight.text)
  const index = packMemorySection({ ...input, thoughts: [{ ...input.thoughts[0]!, index: true }], budgetTokens: 240 })
  assert.equal(index.text, compact.text)
})

test('the packer fills cards, then procedures, then thoughts and learned entries by alternating rank', () => {
  const line = (id: string, score?: number) => ({ id, text: `${id} ${'z'.repeat(80)}`,
    ...(score === undefined ? {} : { score }) })
  const packed = packMemorySection({
    budgetTokens: 900,
    cards: [line('card')],
    learned: [line('learned-1'), line('learned-2')],
    procedures: [line('p-1', 0.9), line('p-2', 0.8), line('p-3', 0.7), line('p-4', 0.95), line('p-low', 0.1)],
    thoughts: [line('t-1'), line('t-2'), line('t-3')],
  })
  assert.deepEqual(packed.selected.procedures.map((entry) => entry.id), ['p-1', 'p-2', 'p-3'])
  assert.deepEqual(packed.omitted.map((entry) => [entry.id, entry.reason]), [['p-4', 'budget'], ['p-low', 'floor']])
  assert.deepEqual(packed.text?.split('\n\n').map((part) => part.split('\n')[0]), [
    'How the person asking wants to be treated:', 'Procedures that may apply:', 'Relevant long-term memories:',
    'Learned memories:',
  ])
  const tight = packMemorySection({ budgetTokens: 60, cards: [], learned: [line('learned-1'), line('learned-2')],
    procedures: [], thoughts: [line('t-1'), line('t-2')] })
  assert.deepEqual([...tight.selected.thoughts, ...tight.selected.learned].map((entry) => entry.id),
    ['t-1', 'learned-1'], 'one of each before a second of either')
  assert.ok(tight.tokens <= 60)
})

test('standing facts take only the budget ranked entries left, after them, and never displace one', () => {
  const line = (id: string) => ({ id, text: `${id} ${'z'.repeat(80)}` })
  const ranked = { cards: [], learned: [line('learned-1'), line('learned-2')], procedures: [],
    thoughts: [line('t-1'), line('t-2'), line('t-3')] }
  const standing = Array.from({ length: 30 }, (_, index) => line(`fact-${index + 1}`))
  for (const budgetTokens of [60, 150, 240, 480, 900]) {
    const without = packMemorySection({ ...ranked, budgetTokens })
    const packed = packMemorySection({ ...ranked, budgetTokens, standing })
    const kept = packed.selected.thoughts.map((entry) => entry.id)
    const rankedKept = without.selected.thoughts.map((entry) => entry.id)
    assert.deepEqual(kept.slice(0, rankedKept.length), rankedKept, `ranked thoughts first at ${budgetTokens}`)
    assert.deepEqual(packed.selected.learned, without.selected.learned, `learned entries untouched at ${budgetTokens}`)
    assert.ok(kept.slice(rankedKept.length).every((id) => id.startsWith('fact-')))
    assert.ok(packed.tokens <= budgetTokens)
  }
  assert.equal(packMemorySection({ ...ranked, budgetTokens: 60, standing }).selected.thoughts.length, 1,
    'a block its ranked entries fill holds no standing fact')
  const roomy = packMemorySection({ ...ranked, budgetTokens: 900, standing })
  assert.deepEqual(roomy.selected.thoughts.slice(3, 6).map((entry) => entry.id), ['fact-1', 'fact-2', 'fact-3'],
    'newest first, as recall hands them over')
  assert.ok(roomy.selected.thoughts.length - 3 <= MAX_STANDING_FACTS)
  assert.ok(!roomy.selected.thoughts.some((entry) => entry.id === `fact-${MAX_STANDING_FACTS + 1}`))
  // With nothing ranked, the block is the person's standing facts alone.
  const alone = packMemorySection({ budgetTokens: 240, cards: [], learned: [], procedures: [], thoughts: [],
    standing: [line('fact-1')] })
  assert.equal(alone.text?.split('\n')[0], 'Relevant long-term memories:')
  assert.deepEqual(alone.selected.thoughts.map((entry) => entry.id), ['fact-1'])
})

test('a thought below its embedding model\'s floor is dropped, and an unmeasured model has no floor', () => {
  const thought = (id: string, score?: number) => ({ id, text: id, ...(score === undefined ? {} : { score }) })
  const thoughts = [thought('close', 0.71), thought('far', 0.42), thought('unknown')]
  const floored = packMemorySection({ budgetTokens: 900, cards: [], learned: [], procedures: [], thoughts,
    thoughtFloor: thoughtFloorFor('jina-embeddings-v3') })
  assert.deepEqual(floored.selected.thoughts.map((entry) => entry.id), ['close', 'unknown'])
  assert.deepEqual(floored.omitted, [{ id: 'far', reason: 'floor', section: 'memory_thoughts' }])
  assert.equal(thoughtFloorFor('some-local-model'), null)
  const unmeasured = packMemorySection({ budgetTokens: 900, cards: [], learned: [], procedures: [], thoughts,
    thoughtFloor: thoughtFloorFor('some-local-model') })
  assert.equal(unmeasured.selected.thoughts.length, 3)
})


test('automatic recall labels a captured request before truncating its body', () => {
  const id = '33333333-3333-4333-8333-333333333333'
  const rendered = buildMemoryContext({ memories: [{ id, similarity: 0.9,
    content: `Prepare a dossier. ${'Unverified request. '.repeat(100)}`,
    metadata: { memory_origin: 'user_authored_team_message' } }] })
  assert.match(rendered.text!, /User message \(statement\/request, not verified completion\)/)
  assert.ok(rendered.text!.includes(`[memory ${id}]`), 'retain the exact reference within the entry cap')
  assert.ok(rendered.text!.includes('Prepare a dossier.'))
  assert.ok(!rendered.text!.includes('Unverified request. '.repeat(20)))
})

test('bounded automatic recall marks a legacy completed run as an unverified report', () => {
  const rendered = buildMemoryContext({ memories: [{ id: 'legacy-episode', similarity: 0.9,
    content: 'Run completed for Find a readiness document. User asked: find its blockers.',
    metadata: { memory_origin: 'post_run_consolidation', kind: 'experience' } }] })
  assert.match(rendered.text!, /Run episode \(unverified agent report, not proof of task success\)/)
  assert.ok(rendered.text!.includes('[memory legacy-episode]'))
})

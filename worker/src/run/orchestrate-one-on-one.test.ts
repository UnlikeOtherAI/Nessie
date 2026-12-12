import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ORGANIZATION_ID, DM_ID, TRIGGER_ID, PERSON_ID, AGENT_ID, OTHER_AGENT_ID, E1, E2,
  agent, jev, payload, trigger, windowPrisma, decide, roomFixture, type Evaluation,
} from './orchestrate-one-on-one.fixture.js'

import { judgeOneOnOneTurn, type DecisionModelClient } from '@nessie/runtime'
import { PERSON_MESSAGE_AUTHORSHIP, parseAgentId, type OrchestrateDecideJobPayload } from '@nessie/schemas'

import { executeOrchestrateDecideJob } from './orchestrate.js'
import { answerInMainChat, decideOneOnOneTurn } from './orchestrate-one-on-one.js'

/**
 * One-on-one rooms (docs/standards/reply-threads.md → "One-on-one rooms").
 *
 * Jev is faked here: what is under test is what the orchestrator asks it, what
 * it does with each answer, and that every doubt ends in the plain answer — a
 * written reply in the main chat. The fixture turns are Czech, slang and
 * misspelled on purpose: nothing here may depend on reading them.
 */

test('the fallback answers every reply in the main chat and leaves reactions alone', () => {
  assert.deepEqual(answerInMainChat([
    { action: 'reply', agentId: AGENT_ID, replyPlacement: 'thread' },
    { action: 'acknowledge', agentId: AGENT_ID, emoji: '👍' },
  ]), [
    { action: 'reply', agentId: AGENT_ID, replyPlacement: 'channel' },
    { action: 'acknowledge', agentId: AGENT_ID, emoji: '👍' },
  ])
})

test('going back to an earlier message can put the answer under it as a thread', async () => {
  const judge = jev({ response: ['reply', 0.93], earlier: ['m1', 0.9], reference: ['thread', 0.86] })
  const room = windowPrisma()
  const decisions = await decide({ decisionClient: judge.client, prisma: room.prisma }, 'wait wat was the launch date again??')

  assert.deepEqual(decisions, [{
    action: 'reply', agentId: AGENT_ID, replyPlacement: 'thread',
    earlierMessageId: E1, earlierReference: 'thread',
  }])
  const asked = judge.calls[0]!
  // The agent's outline is the turn right before, so Jev is also asked whether it is corrected.
  assert.deepEqual(Object.keys(asked.questions), ['response', 'reaction', 'earlier', 'reference', 'previous_reply'])
  // The exchange immediately above the latest message is where a reply already
  // sits, so only the turns before it are offered as "earlier".
  assert.deepEqual(Object.keys(asked.questions.earlier!.criteria), ['none', 'm1', 'm2'])
  assert.match(asked.questions.earlier!.criteria.m1!, /^The person: launch je 12\. října/)
  assert.match(asked.questions.earlier!.criteria.m2!, /^The agent: Noted/)
  assert.equal(asked.state.latest_message, 'wait wat was the launch date again??')
  // Only the main chat is read for a top-level message.
  assert.deepEqual((room.reads[0] as { where: { rootMessageId: unknown } }).where.rootMessageId, null)
})

test('the judgement is pinned once, with what Jev read as its lineage', async () => {
  const judge = jev({ response: ['reply', 0.93], earlier: ['m1', 0.9], reference: ['thread', 0.86] })
  const room = windowPrisma()
  await decide({ decisionClient: judge.client, prisma: room.prisma }, 'wait wat was the launch date again??')

  const snapshot = room.pinned[0] as Record<string, unknown>
  assert.equal(snapshot.policyFingerprint, 'one-on-one')
  assert.equal(snapshot.authorizer, null)
  assert.equal('correctsPreviousReply' in snapshot, false)
  assert.deepEqual(snapshot.basisScopes, [])
  // The person's own words in their private DM, once — exactly what the
  // transcript would admit for the same turns. An unsure correction pins nothing.
  assert.deepEqual(snapshot.disclosureSources, [{ sourceAuthorUserId: PERSON_ID, sourceChannelId: DM_ID }])
  assert.deepEqual(
    (snapshot.choices as Array<{ questionId: string; meetsThreshold: boolean }>)
      .map(({ questionId, meetsThreshold }) => [questionId, meetsThreshold]),
    [['response', true], ['reaction', false], ['earlier', true], ['reference', true], ['previous_reply', false]],
  )
})

test('a link keeps the answer in the main chat and names the earlier message', async () => {
  const judge = jev({ response: ['reply', 0.9], earlier: ['m2', 0.88], reference: ['link', 0.91] })
  const decisions = await decide({ decisionClient: judge.client, prisma: windowPrisma().prisma }, 'jak jsme to měli s tím launchem?')

  assert.deepEqual(decisions, [{
    action: 'reply', agentId: AGENT_ID, replyPlacement: 'channel',
    earlierMessageId: E2, earlierReference: 'link',
  }])
})

test('an unsure reference choice mentions the earlier message in words', async () => {
  const judge = jev({ response: ['reply', 0.9], earlier: ['m1', 0.9], reference: ['thread', 0.6] })
  const decisions = await decide({ decisionClient: judge.client, prisma: windowPrisma().prisma }, 'the launch thing again?')

  assert.deepEqual(decisions, [{
    action: 'reply', agentId: AGENT_ID, replyPlacement: 'channel',
    earlierMessageId: E1, earlierReference: 'mention',
  }])
})

test('a thank-you is acknowledged with the reaction Jev chose, and nothing runs', async () => {
  const judge = jev({ response: ['acknowledge', 0.95], reaction: ['thanks', 0.9] })
  const decisions = await decide({ decisionClient: judge.client, prisma: windowPrisma().prisma }, 'díky moc!!')

  assert.deepEqual(decisions, [{ action: 'acknowledge', agentId: AGENT_ID, emoji: '❤️' }])
})

test('an acknowledgement with an unsure reaction still gets a neutral one', async () => {
  const judge = jev({ response: ['acknowledge', 0.95], reaction: ['celebrate', 0.4] })
  const decisions = await decide({ decisionClient: judge.client, prisma: windowPrisma().prisma }, 'k cool')

  assert.deepEqual(decisions, [{ action: 'acknowledge', agentId: AGENT_ID, emoji: '👍' }])
})

test('a request to do something is done and marked, not written about', async () => {
  const judge = jev({ response: ['act', 0.9] })
  const decisions = await decide({ decisionClient: judge.client, prisma: windowPrisma().prisma }, 'pls add mléko to my shoping list')

  assert.deepEqual(decisions, [{
    action: 'reply', agentId: AGENT_ID, replyPlacement: 'channel', acknowledgeWhenDone: true,
  }])
})

test('every uncertain choice ends in a written answer in the main chat', async () => {
  const judge = jev({ response: ['acknowledge', 0.6], earlier: ['m1', 0.7], reference: ['thread', 0.95] })
  const decisions = await decide({ decisionClient: judge.client, prisma: windowPrisma().prisma }, 'hmm')

  assert.deepEqual(decisions, [{ action: 'reply', agentId: AGENT_ID, replyPlacement: 'channel' }])
})

test('a message inside a reply thread keeps its thread and is offered nothing earlier', async () => {
  const judge = jev({ response: ['reply', 0.9] })
  const room = windowPrisma()
  const decisions = await decide(
    { decisionClient: judge.client, prisma: room.prisma },
    'a ještě jedna věc k tomu',
    { rootMessageId: E1 },
  )

  assert.deepEqual(decisions, [{ action: 'reply', agentId: AGENT_ID, replyPlacement: 'thread' }])
  assert.deepEqual(Object.keys(judge.calls[0]!.questions), ['response', 'reaction', 'previous_reply'])
  assert.deepEqual(
    (room.reads[0] as { where: { OR: unknown } }).where.OR,
    [{ id: E1 }, { rootMessageId: E1 }],
  )
})

test('without an evaluation client there is no judgement and nothing is read', async () => {
  const room = windowPrisma()
  assert.equal(await decide({ prisma: room.prisma }, 'hello?'), null)
  assert.deepEqual(room.reads, [])
})

test('a failed evaluation leaves the room its structural answer', async () => {
  const room = windowPrisma()
  const client: DecisionModelClient = {
    evaluate: async () => { throw new Error('token not allowed for vercel') },
  }
  assert.equal(await decide({ decisionClient: client, prisma: room.prisma }, 'hello?'), null)
  assert.deepEqual(room.pinned, [])
})

const pinned = (decisions: unknown[]) => ({
  policyFingerprint: 'one-on-one',
  authorizer: null,
  basisScopes: [],
  disclosureSources: [],
  decisions,
})

test('a redelivered turn reads its pinned judgement back instead of judging again', async () => {
  const judge = jev({ response: ['reply', 0.9] })
  const decisions = await decide(
    { decisionClient: judge.client, prisma: windowPrisma().prisma },
    'wait wat was the launch date again??',
    { channelDecision: pinned([{ action: 'acknowledge', agentId: AGENT_ID, emoji: '🎉' }]) },
  )

  assert.deepEqual(decisions, [{ action: 'acknowledge', agentId: AGENT_ID, emoji: '🎉' }])
  assert.deepEqual(judge.calls, [])
})

test('a pinned judgement for another agent is no judgement for this room', async () => {
  const decisions = await decide(
    { decisionClient: jev({}).client, prisma: windowPrisma().prisma },
    'hello?',
    { channelDecision: pinned([{ action: 'reply', agentId: OTHER_AGENT_ID, replyPlacement: 'channel' }]) },
  )
  assert.equal(decisions, null)
})

test('a channel policy’s snapshot is never read back as a one-on-one judgement', async () => {
  const decisions = await decide(
    { decisionClient: jev({}).client, prisma: windowPrisma().prisma },
    'hello?',
    {
      channelDecision: {
        ...pinned([{ action: 'reply', agentId: AGENT_ID, policyWork: true, promptOverride: 'Do the work.' }]),
        policyFingerprint: 'sha256-of-a-channel-policy',
      },
    },
  )
  assert.equal(decisions, null)
})

test('when a concurrent delivery pinned first, its judgement is the answer', async () => {
  const judge = jev({ response: ['act', 0.9] })
  const room = windowPrisma({
    claimed: false,
    pinnedByOther: pinned([{ action: 'reply', agentId: AGENT_ID, replyPlacement: 'channel' }]),
  })
  const decisions = await decide({ decisionClient: judge.client, prisma: room.prisma }, 'udělej to')
  assert.deepEqual(decisions, [{ action: 'reply', agentId: AGENT_ID, replyPlacement: 'channel' }])
})

/**
 * The same rules end to end through `executeOrchestrateDecideJob`, down to the
 * run row the dispatch writes — the placement a run is created with is what the
 * room actually shows.
 */
const threadedModelAnswer = JSON.stringify({ action: 'reply', agentId: AGENT_ID, replyPlacement: 'thread' })

test('a ticket question in a DM gets its threaded reply without interpreting the selection as a card answer', async () => {
  const judge = jev({ response: ['acknowledge', 0.99] })
  const fixture = roomFixture({
    channel: { type: 'dm', memberCount: 1 }, decisionClient: judge.client,
    ticketReply: { rootMessageId: E1, metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP,
      ticketReference: { action: 'explain', messageId: E1, taskIds: [E2] } } },
  })
  const job: OrchestrateDecideJobPayload = payload('Explain priority')
  await executeOrchestrateDecideJob(fixture.deps, { ...job, agentMentions: [{ type: 'agent', agentId: parseAgentId(AGENT_ID) }] })
  assert.deepEqual(judge.calls, [])
  assert.deepEqual(fixture.modelCalls, [])
  assert.deepEqual(fixture.runs.map(run => run.replyPlacement), ['thread'])
})

test('an ordinary wake queued for a ticket-work reference cannot start a sender-authorized run', async () => {
  const fixture = roomFixture({
    channel: { type: 'standard', memberCount: 3 }, threadMetadata: { taskId: E2, triggerId: TRIGGER_ID },
    ticketReply: { rootMessageId: E1, metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP,
      ticketReference: { action: 'send', messageId: E1, taskIds: [E2] } } },
  })
  const job: OrchestrateDecideJobPayload = payload('My shortlist')
  await executeOrchestrateDecideJob(fixture.deps, { ...job, agentMentions: [{ type: 'agent', agentId: parseAgentId(AGENT_ID) }] })
  assert.deepEqual(fixture.modelCalls, [])
  assert.deepEqual(fixture.runs, [])
})

test('a card press wakes the card’s agent without asking Jev or the model', async () => {
  // Jev would only react to "Allow" — which would leave the agent that asked waiting.
  const judge = jev({ response: ['acknowledge', 0.99], engagement: ['none', 0.99] })
  for (const channel of [
    { memberCount: 1, type: 'dm' as const },
    { memberCount: 3, type: 'standard' as const },
  ]) {
    const fixture = roomFixture({
      channel, decisionClient: judge.client, modelAnswer: JSON.stringify({ action: 'none' }), pressedCardOf: AGENT_ID,
    })
    await executeOrchestrateDecideJob(fixture.deps, payload('Allow · Env: prod'))

    assert.deepEqual(fixture.modelCalls, [])
    assert.deepEqual(fixture.runs.map(run => run.replyPlacement), ['thread'])
  }
  assert.deepEqual(judge.calls, [])
})

test('a reply that answers no card is judged as before', async () => {
  const fixture = roomFixture({
    channel: { memberCount: 3, type: 'standard' },
    modelAnswer: JSON.stringify({ action: 'none' }),
    pressedCardOf: '00000000-0000-4000-8000-0000000000ff',
  })
  await executeOrchestrateDecideJob(fixture.deps, payload('Allow'))

  // The card belongs to an agent that is not in the room: nothing structural to wake.
  assert.deepEqual(fixture.modelCalls, ['chat'])
  assert.deepEqual(fixture.runs, [])
})

test('a one-on-one turn Jev judged never reaches the engagement model', async () => {
  const fixture = roomFixture({
    channel: { memberCount: 1, type: 'dm' },
    decisionClient: jev({ response: ['reply', 0.9] }).client,
    modelAnswer: threadedModelAnswer,
  })
  await executeOrchestrateDecideJob(fixture.deps, payload('co mám dnes na práci?'))

  assert.deepEqual(fixture.modelCalls, [])
  assert.deepEqual(fixture.runs.map(run => run.replyPlacement), ['channel'])
})

test('without Jev an agent DM still answers every message, in the main chat', async () => {
  // The engagement model would stay out; a one-on-one room never asks it.
  const fixture = roomFixture({ channel: { memberCount: 1, type: 'dm' }, modelAnswer: JSON.stringify({ action: 'none' }) })
  await executeOrchestrateDecideJob(fixture.deps, payload('co mám dnes na práci?'))

  assert.deepEqual(fixture.modelCalls, [])
  assert.deepEqual(fixture.runs.map(run => run.replyPlacement), ['channel'])
})

test('a failing Jev still leaves the one-on-one message answered', async () => {
  const fixture = roomFixture({
    channel: { memberCount: 1, type: 'dm' },
    decisionClient: { evaluate: async () => { throw new Error('ledger down') } },
    modelAnswer: JSON.stringify({ action: 'none' }),
  })
  await executeOrchestrateDecideJob(fixture.deps, payload('stihneš to do pátku?'))

  assert.deepEqual(fixture.modelCalls, [])
  assert.deepEqual(fixture.runs.map(run => run.replyPlacement), ['channel'])
})

/** What a shared room asks Jev: whether an agent engages — never the one-on-one turn. */
const askedRoomEngagementOnly = (calls: Evaluation[]): void => {
  assert.equal(calls.length, 1)
  assert.ok('engagement' in calls[0]!.questions)
  assert.ok(!('response' in calls[0]!.questions))
}

test('a shared room is never judged as a one-on-one turn and keeps its reply thread', async () => {
  // Jev is unsure whether to engage, so the generative orchestrator decides as before.
  const judge = jev({ response: ['reply', 0.9] })
  const fixture = roomFixture({
    channel: { memberCount: 3, type: 'standard' },
    decisionClient: judge.client,
    modelAnswer: threadedModelAnswer,
  })
  await executeOrchestrateDecideJob(fixture.deps, payload('can someone check the invoice?'))

  askedRoomEngagementOnly(judge.calls)
  assert.deepEqual(fixture.modelCalls, ['chat'])
  assert.deepEqual(fixture.runs.map(run => run.replyPlacement), ['thread'])
})

test('a DM between two people is a shared room too', async () => {
  const judge = jev({ response: ['reply', 0.9] })
  const fixture = roomFixture({
    channel: { memberCount: 2, type: 'dm' },
    decisionClient: judge.client,
    modelAnswer: threadedModelAnswer,
  })
  await executeOrchestrateDecideJob(fixture.deps, payload('can u check the invoice'))

  askedRoomEngagementOnly(judge.calls)
  assert.deepEqual(fixture.runs.map(run => run.replyPlacement), ['thread'])
})

test('a shared room Jev is sure about never reaches the engagement model', async () => {
  const judge = jev({ engagement: ['reply', 0.93], placement: ['thread', 0.9] })
  const fixture = roomFixture({
    channel: { memberCount: 3, type: 'standard' },
    decisionClient: judge.client,
    modelAnswer: JSON.stringify({ action: 'none' }),
  })
  await executeOrchestrateDecideJob(fixture.deps, payload('mrkne někdo na tu fakturu?'))

  askedRoomEngagementOnly(judge.calls)
  assert.deepEqual(fixture.modelCalls, [])
  assert.deepEqual(fixture.runs.map(run => run.replyPlacement), ['thread'])
})

const OFFER_CARD_ID = '00000000-0000-4000-8000-0000000000c2'
const OFFER_MESSAGE_ID = '00000000-0000-4000-8000-0000000000c3'

/** The agent's last main-chat message is an open card of prepared buttons. */
const offeredRoom = (card: Record<string, unknown> = {}) => {
  const room = windowPrisma()
  const claims: unknown[] = []
  const published: unknown[] = []
  const row: Record<string, unknown> = {
    agentId: AGENT_ID, expiresAt: null, id: OFFER_CARD_ID, messageId: OFFER_MESSAGE_ID,
    preparedActions: { friday: { arguments: { day: 'friday' }, tool: 'room_book' } },
    respondentUserIds: [PERSON_ID], status: 'open', waitRunId: null,
    spec: {
      schemaVersion: 1, title: 'Book the Aquarium room',
      blocks: [{ type: 'text', markdown: 'Which slot?' }],
      actions: [
        { key: 'thursday', label: 'Thu 10:00', style: 'primary', submits: false },
        { key: 'friday', label: 'Fri 14:00', style: 'secondary', submits: false },
      ],
    },
    ...card,
  }
  const prisma = {
    ...(room.prisma as object),
    message: {
      ...(room.prisma as { message: object }).message,
      findFirst: async () => ({ basisScopes: [], id: OFFER_MESSAGE_ID }),
    },
    agentCard: {
      findUnique: async ({ where }: { where: { messageId: string } }) =>
        where.messageId === OFFER_MESSAGE_ID ? row : null,
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        claims.push(data)
        return { count: row.status === 'open' ? 1 : 0 }
      },
    },
  }
  const realtimeTransport = {
    publishWs: async (_scopes: unknown, event: unknown) => { published.push(event) },
  } as never
  return { claims, pinned: room.pinned, prisma: prisma as never, published, realtimeTransport }
}

const answerCard = (
  room: ReturnType<typeof offeredRoom>,
  judge: ReturnType<typeof jev>,
  content: string,
) => decideOneOnOneTurn(
  { decisionClient: judge.client, prisma: room.prisma, realtimeTransport: room.realtimeTransport },
  {
    agent,
    channel: { organizationId: ORGANIZATION_ID, visibility: 'private' },
    payload: payload(content),
    trigger: { ...trigger(), userId: PERSON_ID },
  },
)

test('words that take a prepared button as offered answer its card, in the main chat', async () => {
  const room = offeredRoom()
  const judge = jev({
    response: ['acknowledge', 0.9], offer_answer: ['b_friday', 0.97], offer_exact: ['exact', 0.98],
  })
  const decisions = await answerCard(room, judge, 'pátek se hodí 👍')

  // Only the prepared button is offered, and Jev reads the card as the person did.
  assert.deepEqual(Object.keys(judge.calls[0]!.questions.offer_answer!.criteria), ['none', 'b_friday'])
  assert.match(String(judge.calls[0]!.state.offered_card), /Book the Aquarium room/)
  assert.deepEqual(room.claims, [{
    resolvedActionKey: 'friday', resolvedAt: (room.claims[0] as { resolvedAt: Date }).resolvedAt,
    resolvedByUserId: PERSON_ID, responseMessageId: TRIGGER_ID, status: 'resolved',
  }])
  assert.equal((room.published[0] as { event: string }).event, 'card.updated')
  // An answer is owed a run, even where Jev alone would only have reacted.
  assert.deepEqual(decisions, [{ action: 'reply', agentId: AGENT_ID, replyPlacement: 'channel' }])
})

test('a changed detail, doubt, or a card someone else must answer claims nothing', async () => {
  const cases: Array<[Record<string, unknown>, Record<string, [string, number]>]> = [
    [{}, { offer_answer: ['b_friday', 0.97], offer_exact: ['changed', 0.98] }],
    [{}, { offer_answer: ['b_friday', 0.8], offer_exact: ['exact', 0.98] }],
    [{ respondentUserIds: [OTHER_AGENT_ID] }, { offer_answer: ['b_friday', 0.99], offer_exact: ['exact', 0.99] }],
    [{ waitRunId: OTHER_AGENT_ID }, { offer_answer: ['b_friday', 0.99], offer_exact: ['exact', 0.99] }],
    [{ status: 'resolved' }, { offer_answer: ['b_friday', 0.99], offer_exact: ['exact', 0.99] }],
  ]
  for (const [card, answers] of cases) {
    const room = offeredRoom(card)
    await answerCard(room, jev({ response: ['reply', 0.9], ...answers }), 'pátek, ale ve tři?')
    assert.deepEqual(room.claims, [], JSON.stringify(card))
  }
})

test('a typed answer claimed while it was judged still gets its card\u2019s run', async () => {
  // This delivery's judgement says "only react"; meanwhile a concurrent one
  // claimed the card with this very message as its answer.
  const judge = jev({ response: ['acknowledge', 0.95], reaction: ['agree', 0.9] })
  const fixture = roomFixture({
    channel: { memberCount: 1, type: 'dm' },
    claimedWhileJudgedBy: AGENT_ID,
    decisionClient: judge.client,
    modelAnswer: JSON.stringify({ action: 'none' }),
  })
  await executeOrchestrateDecideJob(fixture.deps, payload('pátek se hodí'))

  assert.equal(judge.calls.length, 1)
  assert.deepEqual(fixture.runs.map(run => run.replyPlacement), ['channel'])
})


test('personal source omits optional judge before private window loading', async () => {
  const room = windowPrisma({ personal: true })
  const judge = { judge: async () => { throw new Error('Deployment judgement must remain unused') } } as never
  assert.equal(await decide({ decisionClient: judge, prisma: room.prisma }, 'pokračuj pls'), null)
  assert.deepEqual(room.reads, [])
})

/** The window, plus the reads and writes a next-turn outcome makes. */
const verdictRoom = (previous: { metadata: unknown; role: string } | null) => {
  const room = windowPrisma()
  const outcomes: unknown[][] = []
  const prisma = room.prisma as unknown as Record<string, Record<string, unknown>>
  prisma.message!.findFirst = async () => previous
  prisma.run!.findUnique = async () => ({ agentId: AGENT_ID })
  ;(prisma as Record<string, unknown>).$queryRawUnsafe = async (...args: unknown[]) => {
    outcomes.push(args.slice(1))
    return []
  }
  return { ...room, outcomes }
}

const PREVIOUS_RUN = '00000000-0000-4000-8000-0000000000e1'

test('Jev’s sure verdict on the reply right before is pinned and becomes its run’s outcome', async () => {
  // Accepting, in Czech slang; correcting, misspelled English: the words are Jev's to read.
  for (const [text, verdict, outcome] of [
    ['jo super, dik moc', 'accepts', null],
    ['thats wrnog, i said tusday not thursday', 'corrects', 'fail'],
  ] as const) {
    const judge = jev({ response: ['reply', 0.93], previous_reply: [verdict, 0.9] })
    const room = verdictRoom({ metadata: { postedByRunId: PREVIOUS_RUN }, role: 'assistant' })
    await decide({ decisionClient: judge.client, prisma: room.prisma }, text)
    assert.equal((room.pinned[0] as { correctsPreviousReply?: boolean }).correctsPreviousReply, verdict === 'corrects')
    assert.deepEqual(room.outcomes, outcome ? [[null, PREVIOUS_RUN, ORGANIZATION_ID, outcome, 'next_turn']] : [])
  }
})

test('an unsure verdict, or a previous turn no run wrote, writes no outcome', async () => {
  const unsure = verdictRoom({ metadata: { postedByRunId: PREVIOUS_RUN }, role: 'assistant' })
  await decide({ decisionClient: jev({ previous_reply: ['corrects', 0.6] }).client, prisma: unsure.prisma }, 'hmm nevim')
  assert.deepEqual(unsure.outcomes, [])

  const unowned = verdictRoom({ metadata: null, role: 'assistant' })
  await decide({ decisionClient: jev({ previous_reply: ['corrects', 0.95] }).client, prisma: unowned.prisma }, 'no')
  assert.deepEqual(unowned.outcomes, [])
})

test('the previous-reply question is asked only when an agent reply comes right before', async () => {
  const judge = jev({})
  await judgeOneOnOneTurn(judge.client, {
    agent, content: 'a dalsi vec', earlierMessages: [],
    recentMessages: [{ content: 'Hotovo.', role: 'assistant' }, { content: 'diky', role: 'user' }],
    usage: {} as never,
  })
  assert.equal('previous_reply' in judge.calls[0]!.questions, false)
})

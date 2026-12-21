import assert from 'node:assert/strict'
import test from 'node:test'
import { judgeOneOnOneTurn } from '@nessie/runtime'
import { AGENT_ID, ORGANIZATION_ID, agent, decide, jev, windowPrisma } from './orchestrate-one-on-one.fixture.js'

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

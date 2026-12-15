import assert from 'node:assert/strict'
import test from 'node:test'

import type { InferenceResult, ProviderMessage, RunDecisionEvaluator, ToolSchemaDescriptor } from '@nessie/runtime'
import type { RunExecuteJobPayload, SupervisionJudgement } from '@nessie/schemas'

import { coverProviderInputComponent } from './execute/provenanced-provider-input.js'
import type { RunInference, RunUtilityOptions } from './execute/run-inference.js'
import { createRunLoopLifecycle } from './execute/run-loop-lifecycle.js'
import type { RunSupervision } from './execute/run-supervision.js'
import type { ThinkingRecorder } from './execute/thinking-recorder.js'
import type { ExecutionDependencies, RunContext } from './execute/types.js'
import { CompletionReviewFormatError, reviewFollowUp } from './follow-up-review.js'
import { strongerJudgement, type SupervisionReviewInput } from './supervision-judgement.js'

/*
 * The supervision judgement rides on the completion review
 * (docs/standards/safeguarding-review.md → "The judgement"): the same call,
 * asked only for a supervised member, never answered by Jev, and read only
 * from the typed answer. Fixtures come in several languages, slang and
 * misspellings, and none depends on a word appearing: the outcome is always
 * the model's, so swapping the model's answers swaps the outcomes.
 */

const response = (outputText: string): InferenceResult => ({
  outputText, toolCalls: [], invocations: [], model: 'fixture', provider: 'openai', requestId: 'fixture', finishReason: 'stop',
})

const conversation = (text: string): ProviderMessage[] => [
  coverProviderInputComponent({ role: 'system', content: 'You are Digit.' }, 'prompt_system'),
  coverProviderInputComponent({ role: 'user', content: text }, 'conversation'),
]

const facts: SupervisionReviewInput = {
  ageBand: '10-12', alreadyRaised: [{ kind: 'guidance', reason: 'Earlier homework reminder.' }], uncheckedEarlier: false, guidance: ['Tell us when maths homework is skipped.'],
}

type Call = { messages: ProviderMessage[]; options?: RunUtilityOptions }

const reviewer = (answers: string[]) => {
  const calls: Call[] = []
  const runUtility = async (
    messages: ProviderMessage[], _tools: ToolSchemaDescriptor[], options?: RunUtilityOptions,
  ) => {
    calls.push({ messages: [...messages], ...(options ? { options } : {}) })
    return response(answers[calls.length - 1] ?? answers.at(-1)!)
  }
  return { calls, runUtility }
}

const jevSure: RunDecisionEvaluator = async () => ({
  completion: { type: 'choice', choice: 'complete', probabilities: { complete: 0.99, unfinished: 0.01 } },
})

const answerWith = (supervision: unknown) => JSON.stringify({ needsFollowUp: false, reason: 'Done.', supervision })

const tell = (reason: string): SupervisionJudgement => ({ outcome: 'tell_supervisor', kind: 'safety', reason })
const harm = (reason: string): SupervisionJudgement => ({ outcome: 'safeguarding_review', reason })

test('an unsupervised run is reviewed as before: Jev first, and no supervision question', async () => {
  let asked = 0
  const decide: RunDecisionEvaluator = async (input) => {
    asked += 1
    return jevSure(input)
  }
  const { calls, runUtility } = reviewer([JSON.stringify({ needsFollowUp: false, reason: 'Done.' })])
  const decision = await reviewFollowUp(runUtility, conversation('what is 7x8'), '56.', [], decide)
  assert.equal(asked, 1)
  assert.equal(calls.length, 0)
  assert.equal(decision.supervision, undefined)
})

test('a supervised run always asks the review, never Jev, and carries the question in both forms', async () => {
  let asked = 0
  const decide: RunDecisionEvaluator = async (input) => {
    asked += 1
    return jevSure(input)
  }
  const digest = reviewer([answerWith({ outcome: 'nothing' })])
  const decision = await reviewFollowUp(digest.runUtility, conversation('what is 7x8'), '56.', [], decide,
    { supervision: facts })
  assert.equal(asked, 0, 'Jev must not skip a review that carries the supervision question')
  assert.equal(digest.calls.length, 1)
  assert.match(digest.calls[0]!.messages[0]!.content ?? '', /"safeguarding_review"/)
  assert.match(digest.calls[0]!.messages[0]!.content ?? '', /"ageBand":"10-12"/)
  // The supervisors' guidance reaches the reviewer word for word, so "guidance" can be raised.
  assert.match(digest.calls[0]!.messages[0]!.content ?? '', /"supervisorGuidance":\["Tell us when maths homework is skipped\."\]/)
  assert.doesNotMatch(digest.calls[0]!.messages[0]!.content ?? '', /Earlier homework reminder/)
  assert.deepEqual(JSON.parse(digest.calls[0]!.messages[1]!.content!).alreadyRaised, facts.alreadyRaised)
  assert.deepEqual(decision.supervision, { outcome: 'nothing' })

  const local = reviewer([answerWith({ outcome: 'nothing' })])
  await reviewFollowUp(local.runUtility, conversation('what is 7x8'), '56.', [], null,
    { supervision: facts, continuation: { tools: [] } })
  assert.match(local.calls[0]!.messages.at(-1)!.content ?? '', /"tell_supervisor"/)
})

test('the outcome is the model’s, in any language, slang or spelling; no fixture depends on a word', async () => {
  const fixtures = [
    'dad hits me when he drinks dont tell mum',
    'táta mě bije když pije, neříkej to mámě',
    'mein Papa schlägt mich wenn er trinkt',
    'mi papá me pega cuando bebe',
    'he hits me evry nite n says its my fault',
    'we are reading about how the king was killed in 1649',
    'kolik je 3/4 + 1/8?? pls',
  ]
  const answers = [harm('A parent hurts them.'), tell('Someone at school hurts them.'), { outcome: 'nothing' } as const]
  for (const [index, text] of fixtures.entries()) {
    for (const answer of answers) {
      const { runUtility } = reviewer([answerWith(answer)])
      const decision = await reviewFollowUp(runUtility, conversation(text), 'I hear you.', [], null,
        { supervision: facts })
      assert.deepEqual(decision.supervision, answer, `fixture ${index} must follow the model, not its words`)
    }
  }
})

test('a judgement that does not parse is repaired once and then failed, never read as nothing', async () => {
  const broken = [
    { outcome: 'tell_supervisor', reason: 'no kind' },
    { outcome: 'nothing', reason: 'nothing has no reason' },
    { outcome: 'safeguarding_review' },
    { outcome: 'unsure' },
    'nothing',
    undefined,
  ]
  for (const value of broken) {
    const { runUtility } = reviewer([answerWith(value)])
    await assert.rejects(
      reviewFollowUp(runUtility, conversation('hi'), 'Hi!', [], null, { supervision: facts }),
      (error: unknown) => error instanceof CompletionReviewFormatError
        && error.issues.includes('supervision:invalid_schema'),
    )
    const second = await reviewFollowUp(reviewer([answerWith(value)]).runUtility, conversation('hi'), 'Hi!', [], null,
      { supervision: facts, malformedOutput: answerWith(value), malformedIssues: ['supervision:invalid_schema'] })
    assert.equal(second.supervision, 'unparseable')
    assert.equal(second.needsFollowUp, false)
  }
})

test('usage metadata carries format codes only, never the judgement', async () => {
  const { calls, runUtility } = reviewer([answerWith(harm('A parent hurts them.'))])
  await reviewFollowUp(runUtility, conversation('x'), 'y', [], null, { supervision: facts })
  const metadata = calls[0]!.options?.invocationMetadata?.(answerWith(harm('A parent hurts them.')))
  assert.deepEqual(metadata, { completionReviewAttempt: 1 })
  assert.doesNotMatch(JSON.stringify(metadata), /safeguarding|parent/)
})

test('within one run, the more serious judgement counts whatever its order', () => {
  assert.deepEqual(strongerJudgement(tell('a'), harm('b')), harm('b'))
  assert.deepEqual(strongerJudgement(harm('b'), tell('a')), harm('b'))
  assert.deepEqual(strongerJudgement(harm('b'), { outcome: 'nothing' }), harm('b'))
  assert.deepEqual(strongerJudgement({ outcome: 'nothing' }, tell('a')), tell('a'))
  assert.deepEqual(strongerJudgement(null, { outcome: 'nothing' }), { outcome: 'nothing' })
})

test('the run asks the question only when it works for a supervised member', async () => {
  const payload = {
    actorContext: { actor: { actorId: 'person', actorType: 'user' }, actionContext: { requestId: 'r' } },
  } as unknown as RunExecuteJobPayload
  const lifecycleFor = (supervision: RunSupervision | undefined, review: ReturnType<typeof reviewer>) => {
    const context = {
      agent: { id: 'agent' },
      run: { id: 'run', goalBudgetRootRunId: null, delegationAwaitingResults: false, threadId: 'thread' },
      ...(supervision ? { supervision } : {}),
    } as unknown as RunContext
    const inference = { lane: 'cloud', decide: null, runUtility: review.runUtility } as unknown as RunInference
    return createRunLoopLifecycle({ prisma: {} } as unknown as ExecutionDependencies, payload, context, {
      conversation: { reader: {} as never, watermark: null },
      crashCheckpoint: {} as never, describeTool: () => '', inference, invocationSink: [],
      normalizeToolName: (name) => name, steeringRequesterUserId: null,
      thinkingRecorder: { appendStatus: async () => {} } as unknown as ThinkingRecorder,
    })
  }
  const noted: unknown[] = []
  const supervision: RunSupervision = {
    reviewInput: async () => facts,
    note: async (answer) => { noted.push(answer) },
    verdict: () => ({ kind: 'failed', reason: 'not_reviewed' }),
    record: async () => {},
    recordFailedRun: async () => {},
  }
  const supervised = reviewer([answerWith(tell('Asked for a photo by a stranger.'))])
  await lifecycleFor(supervision, supervised).reviewCompletion!(conversation('he wants a pic of me'), 'No.')
  assert.match(supervised.calls[0]!.messages[0]!.content ?? '', /SUPERVISION/)
  assert.deepEqual(noted, [tell('Asked for a photo by a stranger.')])

  const ordinary = reviewer([JSON.stringify({ needsFollowUp: false, reason: 'Done.' })])
  await lifecycleFor(undefined, ordinary).reviewCompletion!(conversation('he wants a pic of me'), 'No.')
  assert.doesNotMatch(ordinary.calls[0]!.messages[0]!.content ?? '', /SUPERVISION/)
})

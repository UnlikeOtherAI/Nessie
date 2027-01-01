import assert from 'node:assert/strict'
import test from 'node:test'
import type { DevT3Client } from '@nessie/mcp-manage'
import { assessTicketQuestion, type QuestionAssessmentInput } from './dev-ticket-question-classifier.js'
import { digest } from './dev-ticket-workspace.js'

const sampleCard = {
  requestId: 'req-1',
  questions: [{ id: '0', header: 'Merge', question: 'Private question phrasing?', options: [{ label: 'Yes' }] }],
}

const baseUsage = {
  organizationId: 'org-1', teamId: 'team-1', agentId: 'agent-1', agentKind: 'shared', runId: 'run-1',
} as unknown as QuestionAssessmentInput['usage']

const makeInput = (overrides: Partial<QuestionAssessmentInput> = {}): QuestionAssessmentInput => ({
  client: { readQuestion: async () => sampleCard } as Pick<DevT3Client, 'readQuestion'>,
  threadId: 'thread-1',
  requestId: 'req-1',
  writerId: 'writer-1',
  sessionState: 'waiting',
  hasPullRequest: true,
  hasPendingSend: false,
  willRetry: false,
  classifier: {
    evaluate: async () => ({
      decision: { type: 'choice', choice: 'engineering', probabilities: { engineering: 0.96 } },
    }),
  },
  usage: baseUsage,
  ...overrides,
})

const captureWarnings = async <T>(fn: () => Promise<T>): Promise<{ result: T; warnings: unknown[][] }> => {
  const warnings: unknown[][] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => { warnings.push(args) }
  try {
    return { result: await fn(), warnings }
  } finally {
    console.warn = original
  }
}

test('assessTicketQuestion defers on first classifier failure and logs non-sensitive metadata', async () => {
  const { result, warnings } = await captureWarnings(() => assessTicketQuestion(makeInput({
    willRetry: true,
    classifier: { evaluate: async () => { throw new TypeError('Private question phrasing? timeout') } },
  })))
  assert.equal(result, null)
  assert.equal(warnings.length, 1)
  assert.deepEqual(warnings[0], ['[worker.dev-thread] question classification failed', {
    writerId: 'writer-1', willRetry: true, hasDigest: true, errorName: 'TypeError',
  }])
  assert.doesNotMatch(JSON.stringify(warnings), /Private question phrasing|timeout/)
})

test('assessTicketQuestion preserves verified questionDigest when classifier throws on retry', async () => {
  const { result, warnings } = await captureWarnings(() => assessTicketQuestion(makeInput({
    willRetry: false,
    classifier: { evaluate: async () => { throw new RangeError('classifier failed on Private question phrasing?') } },
  })))
  assert.deepEqual(result, { verdict: 'unknown', questionDigest: digest(sampleCard) })
  assert.equal(warnings.length, 1)
  assert.deepEqual(warnings[0], ['[worker.dev-thread] question classification failed', {
    writerId: 'writer-1', willRetry: false, hasDigest: true, errorName: 'RangeError',
  }])
  assert.doesNotMatch(JSON.stringify(warnings), /Private question phrasing|classifier failed/)
})

test('assessTicketQuestion returns null digest when readQuestion throws on retry', async () => {
  const { result, warnings } = await captureWarnings(() => assessTicketQuestion(makeInput({
    willRetry: false,
    client: { readQuestion: async () => { throw new Error('MCP error -32001: Request timed out') } },
  })))
  assert.deepEqual(result, { verdict: 'unknown', questionDigest: null })
  assert.equal(warnings.length, 1)
  assert.deepEqual(warnings[0], ['[worker.dev-thread] question classification failed', {
    writerId: 'writer-1', willRetry: false, hasDigest: false, errorName: 'Error',
  }])
  assert.doesNotMatch(JSON.stringify(warnings), /-32001|timed out/)
})

test('assessTicketQuestion handles high confidence, low confidence, and initialAnswer', async () => {
  const ok = await assessTicketQuestion(makeInput())
  assert.deepEqual(ok, { verdict: 'engineering', questionDigest: digest(sampleCard) })

  const low = await assessTicketQuestion(makeInput({
    classifier: {
      evaluate: async () => ({
        decision: { type: 'choice', choice: 'engineering', probabilities: { engineering: 0.89 } },
      }),
    },
  }))
  assert.deepEqual(low, { verdict: 'unknown', questionDigest: digest(sampleCard) })

  const prefilled = {
    requestId: 'req-1',
    questions: [{ id: '0', header: 'Q', question: 'Confirm?', options: [{ label: 'Yes' }], initialAnswer: 'Yes' }],
  }
  let evaluated = false
  const skipped = await assessTicketQuestion(makeInput({
    client: { readQuestion: async () => prefilled },
    classifier: { evaluate: async () => { evaluated = true; throw new Error('must not evaluate') } },
  }))
  assert.equal(evaluated, false)
  assert.deepEqual(skipped, { verdict: 'unknown', questionDigest: digest(prefilled) })
})

test('a changed request is never sent to Jev for legacy reassessment', async () => {
  let evaluated = false
  const result = await assessTicketQuestion(makeInput({
    expectedDigest: digest({ ...sampleCard, questions: [] }),
    classifier: { evaluate: async () => { evaluated = true; throw new Error('unexpected inference') } },
  }))
  assert.equal(result?.verdict, 'unknown')
  assert.equal(evaluated, false)
})

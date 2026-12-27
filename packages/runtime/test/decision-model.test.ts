import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createLedgerDecisionClient, DecisionInputLimitError, type DecisionModelClient,
} from '../src/decision-model.js'
import type { PinnedFetch } from '../src/url-safety.js'
import { isCreditsExhaustedError } from '../src/inference/types.js'

const request = {
  state: { text: 'Maybe; let us discuss it.' },
  questions: {
    decision: {
      type: 'choice' as const, instructions: 'What is the decision status?',
      criteria: { proposed: 'Still discussing', confirmed: 'Settled', unrelated: 'No decision' },
    },
  },
  usage: {
    organizationId: 'org', actorId: 'user', actorType: 'user' as const,
    userId: 'user', teamId: 'team', requestId: 'message-123',
  },
}
const response = () => ({
  model: 'jev-1.13.0',
  answers: {
    decision: {
      type: 'choice', choice: 'proposed',
      probabilities: { proposed: 0.95, confirmed: 0.04, unrelated: 0.01 },
    },
  },
  usage: { input_tokens: 300, output_tokens: 32 },
})
const transport = (fetchImpl: PinnedFetch) => ({ fetchImpl, resolveHost: async () => ['8.8.8.8'] })
const base = { baseUrl: 'https://ledger.unlikeotherai.com/v1/openai', apiKey: 'synthetic-test-key' }

test('Ledger evaluation preserves enum options, signed attribution, and input/output usage', async () => {
  let metered = false
  let archived = false
  const client = createLedgerDecisionClient({
    ...base,
    requestHeaders: async (attribution) => {
      assert.equal(attribution.actorId, 'user')
      assert.equal(archived, true, 'exact wire archival precedes credential headers')
      return { 'X-Test-Provenance': 'signed' }
    },
    transport: transport(async (url, init) => {
      assert.equal(url.toString(), 'https://ledger.unlikeotherai.com/v1/typesafe/systemone')
      assert.equal(new Headers(init?.headers).get('X-Test-Provenance'), 'signed')
      const body = JSON.parse(init?.body as string)
      assert.deepEqual(body.questions, request.questions)
      assert.equal(body.model, 'jev-latest')
      assert.equal(body.messages, undefined)
      assert.equal(init?.redirect, 'manual')
      return Response.json(response())
    }),
    recordUsage: async (invocations, attribution) => {
      assert.equal(invocations[0]?.provider, 'typesafe')
      assert.equal(invocations[0]?.model, 'jev-latest')
      assert.equal(invocations[0]?.metadata?.['resolvedModel'], 'jev-1.13.0')
      assert.equal(invocations[0]?.metadata?.['utilityPurpose'], 'decision')
      assert.equal(invocations[0]?.metadata?.['wireProtocol'], 'jev_systemone')
      assert.equal(invocations[0]?.metadata?.['providerInputEvidenceRef'], 'fixture-evidence')
      assert.match(String(invocations[0]?.metadata?.['providerInputBodyHash']), /^[a-f0-9]{64}$/)
      assert.deepEqual(invocations[0]?.usage, { inputTokens: 300, outputTokens: 32 })
      assert.equal(attribution.actorId, 'user')
      metered = true
    },
  })
  let rootSettled = false
  assert.equal((await client.evaluate({ ...request, onBeforeRequest: async (wire) => {
    assert.deepEqual(JSON.parse(wire.body).questions, request.questions)
    assert(wire.requestId)
    archived = true
    return 'fixture-evidence'
  }, onUsage: async (usage) => {
    assert.deepEqual(usage, { inputTokens: 300, outputTokens: 32 })
    rootSettled = true
  } })).decision?.choice, 'proposed')
  assert.equal(rootSettled, true)
  assert.equal(metered, true)
})

test('a caller that will not wait long gives up on a stalled evaluation', async () => {
  const client = createLedgerDecisionClient({
    ...base,
    transport: transport((_url, init) => new Promise<Response>((_resolve, reject) => {
      // `AbortSignal.timeout` does not hold the event loop open, and a stalled
      // fake request holds nothing either: without this the test runner sees
      // an empty loop and cancels the test before the caller's timeout fires.
      const keepAlive = setTimeout(() => undefined, 10_000)
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(keepAlive)
        reject(init.signal?.reason)
      })
    })),
  })
  const startedAt = Date.now()
  await assert.rejects(client.evaluate({ ...request, timeoutMs: 20 }))
  assert.ok(Date.now() - startedAt < 5_000, 'the caller’s own timeout applies, not the default')
})

test('Ledger credit exhaustion remains a typed refusal', async () => {
  const client = createLedgerDecisionClient({
    ...base, transport: transport(async () => Response.json({ error: { code: 'budget_exceeded' } }, { status: 402 })),
  })
  await assert.rejects(client.evaluate(request), isCreditsExhaustedError)
})

test('unknown selected enum values are refused', async () => {
  const body = response()
  body.answers.decision.choice = 'invented'
  const client = createLedgerDecisionClient({ ...base, transport: transport(async () => Response.json(body)) })
  await assert.rejects(client.evaluate(request), /outside the requested options/)
})

test('invalid probability distributions are refused', async () => {
  const body = response()
  body.answers.decision.probabilities.confirmed = 1
  const client = createLedgerDecisionClient({ ...base, transport: transport(async () => Response.json(body)) })
  await assert.rejects(client.evaluate(request), /invalid probability distribution/)
})

test('decision credentials cannot be redirected to a non-Ledger provider', () => {
  assert.throws(() => createLedgerDecisionClient({ ...base, baseUrl: 'https://api.typesafe.ai' }), /Ledger/)
})

const assertInputLimit = async (
  input: Parameters<DecisionModelClient['evaluate']>[0],
  reason: DecisionInputLimitError['reason'],
) => {
  const effects: string[] = []
  const client = createLedgerDecisionClient({
    ...base,
    requestHeaders: async () => { effects.push('sign'); return {} },
    transport: transport(async () => { effects.push('http'); return Response.json(response()) }),
    recordUsage: async () => { effects.push('usage') },
  })
  await assert.rejects(client.evaluate(input), (error: unknown) => {
    assert.ok(error instanceof DecisionInputLimitError)
    assert.equal(error.reason, reason)
    return true
  })
  assert.deepEqual(effects, [], 'Oversized input must stop before signing, HTTP, or metering')
}

test('oversized shared state plus one question is rejected before any side effect', async () => {
  await assertInputLimit({
    ...request, state: { text: 'x'.repeat(12_000) },
    questions: { decision: { ...request.questions.decision, instructions: 'y'.repeat(13_000) } },
  }, 'question_bytes')
})

test('input limits count UTF-8 JSON bytes, including multibyte text and escaping', async () => {
  for (const text of ['決'.repeat(8_000), '\n'.repeat(12_000)]) {
    await assertInputLimit({ ...request, state: { text } }, 'question_bytes')
  }
})

test('aggregate input is bounded even when each state-plus-question fits', async () => {
  await assertInputLimit({
    ...request,
    questions: Object.fromEntries(Array.from({ length: 4 }, (_, index) => [
      `q${index}`, { ...request.questions.decision, instructions: 'x'.repeat(13_000) },
    ])),
  }, 'request_bytes')
})

test('256 Choice options are rejected before signing or HTTP', async () => {
  await assertInputLimit({
    ...request,
    questions: { decision: {
      ...request.questions.decision,
      criteria: Object.fromEntries(Array.from({ length: 256 }, (_, index) => [`o${index}`, 'An option'])),
    } },
  }, 'choice_options')
})

test('255 Choice options are forwarded intact', async () => {
  const criteria = Object.fromEntries(Array.from({ length: 255 }, (_, index) => [`o${index}`, 'An option']))
  const client = createLedgerDecisionClient({
    ...base,
    transport: transport(async (_, init) => {
      assert.deepEqual(JSON.parse(init?.body as string).questions.decision.criteria, criteria)
      return Response.json({
        ...response(),
        answers: { decision: {
          type: 'choice', choice: 'o0',
          probabilities: Object.fromEntries(Object.keys(criteria).map((key) => [key, key === 'o0' ? 1 : 0])),
        } },
      })
    }),
  })
  assert.equal((await client.evaluate({
    ...request, questions: { decision: { ...request.questions.decision, criteria } },
  })).decision?.choice, 'o0')
})

// One typed question (`classify`): the same endpoint, credential, signature,
// limits and metering as `evaluate`, for the three answer types the protocol has.
const typedUsage = request.usage
type EvaluateBody = { model: string; questions: Record<string, unknown>; state: unknown }
const answering = (
  answer: unknown,
  inspect?: (body: EvaluateBody, url: string) => void,
): PinnedFetch => async (url, init) => {
  const body = JSON.parse(init?.body as string) as EvaluateBody
  inspect?.(body, url.toString())
  const [id] = Object.keys(body.questions)
  return Response.json({
    model: 'jev-latest', answers: { [id!]: answer }, usage: { input_tokens: 120, output_tokens: 8 },
  })
}

test('a yes/no question is one signed, metered boolean question', async () => {
  const question = {
    type: 'boolean' as const, instructions: 'Žádá zákazník o vrácení peněz?',
    criteria: { true: 'chce peníze zpět', false: 'cokoli jiného' },
  }
  let metered = false
  const client = createLedgerDecisionClient({
    ...base,
    requestHeaders: async (attribution) => {
      assert.equal(attribution.systemComponent, 'workflow-classifier')
      return { 'X-Test-Provenance': 'signed' }
    },
    transport: transport(async (url, init) => {
      assert.equal(new Headers(init?.headers).get('X-Test-Provenance'), 'signed')
      assert.equal(new Headers(init?.headers).get('Authorization'), `Bearer ${base.apiKey}`)
      return answering({ type: 'noul', noul: 0.91 }, (body, target) => {
        assert.equal(target, 'https://ledger.unlikeotherai.com/v1/typesafe/systemone')
        assert.equal(body.model, 'jev-latest')
        // Text is a state in its own right; it is not wrapped in a record.
        assert.equal(body.state, 'helo, i wnat my mony back pls!! objednávka dorazila rozbitá')
        assert.deepEqual(Object.values(body.questions), [{ ...question, type: 'noul' }])
      })(url, init)
    }),
    recordUsage: async (invocations, attribution) => {
      assert.deepEqual(invocations[0]?.usage, { inputTokens: 120, outputTokens: 8 })
      assert.equal(attribution.systemComponent, 'workflow-classifier')
      metered = true
    },
  })
  assert.deepEqual(
    await client.classify({
      state: 'helo, i wnat my mony back pls!! objednávka dorazila rozbitá', question, usage: typedUsage,
    }),
    { type: 'boolean', probability: 0.91 },
  )
  assert.equal(metered, true)
})

test('a score question sends its ordered rubric and returns the interpolated score', async () => {
  const question = {
    type: 'score' as const, instructions: 'どのくらい緊急ですか？', criteria: ['低い', '普通', '高い'],
  }
  const answer = { type: 'score', score: 1.62, probabilities: { 0: 0.05, 1: 0.28, 2: 0.67 } }
  const client = createLedgerDecisionClient({
    ...base,
    transport: transport(answering(answer, (body) => {
      assert.deepEqual(Object.values(body.questions), [question])
      assert.deepEqual(body.state, { ticket: { subject: 'サーバーが落ちています' } })
    })),
  })
  assert.deepEqual(
    await client.classify({ state: { ticket: { subject: 'サーバーが落ちています' } }, question, usage: typedUsage }),
    answer,
  )
  // The top of the scale is an answer; a score needs no per-level breakdown.
  const top = createLedgerDecisionClient({ ...base, transport: transport(answering({ type: 'score', score: 2 })) })
  assert.deepEqual(await top.classify({ state: 'x', question, usage: typedUsage }), { type: 'score', score: 2 })
})

test('a choice asked as a typed question is held to the options it offered', async () => {
  const question = {
    type: 'choice' as const, instructions: 'Wohin gehört diese Anfrage?',
    criteria: { Rechnung: 'Zahlung oder Rückerstattung', Technik: 'Fehler in der Anwendung' },
  }
  const ask = (answer: unknown) => createLedgerDecisionClient({ ...base, transport: transport(answering(answer)) })
    .classify({ state: ['Ich wurde zweimal belastet.'], question, usage: typedUsage })

  const chosen = { type: 'choice', choice: 'Rechnung', probabilities: { Rechnung: 0.97, Technik: 0.03 } }
  assert.deepEqual(await ask(chosen), chosen)
  await assert.rejects(
    ask({ ...chosen, choice: 'Versand', probabilities: { Rechnung: 0.5, Versand: 0.5 } }),
    /outside the requested options/,
  )
  await assert.rejects(
    ask({ ...chosen, probabilities: { Rechnung: 0.97, Technik: 0.6 } }),
    /invalid probability distribution/,
  )
})

test('a malformed yes/no answer is refused', async () => {
  const question = { type: 'boolean' as const, instructions: 'Is a refund requested?' }
  const ask = (answer: unknown) => createLedgerDecisionClient({ ...base, transport: transport(answering(answer)) })
    .classify({ state: 'I want my money back.', question, usage: typedUsage })

  for (const answer of [
    { type: 'noul', noul: 1.4 },
    { type: 'noul', noul: -0.1 },
    { type: 'noul', noul: 'likely' },
    { type: 'noul' },
    { type: 'boolean', probability: 0.9 },
    { type: 'verdict', probability: 0.5 },
  ]) {
    await assert.rejects(ask(answer), /malformed answer/, JSON.stringify(answer))
  }
  // A well-formed answer to a different question is not this question's answer.
  await assert.rejects(
    ask({ type: 'choice', choice: 'yes', probabilities: { yes: 1 } }),
    /did not answer the question it was asked/,
  )
  await assert.rejects(ask(undefined), /did not answer the question it was asked/)
})

test('a malformed score answer is refused', async () => {
  const question = { type: 'score' as const, instructions: 'How urgent is this?', criteria: ['low', 'medium', 'high'] }
  const ask = (answer: unknown) => createLedgerDecisionClient({ ...base, transport: transport(answering(answer)) })
    .classify({ state: 'The site is down.', question, usage: typedUsage })

  await assert.rejects(ask({ type: 'score', score: 2.4 }), /beyond the requested scale/)
  for (const answer of [
    { type: 'score', score: -1 },
    { type: 'score', score: null },
    { type: 'score', score: 'high' },
    { type: 'score', score: 1, probabilities: { 0: 0.2, 1: 1.3 } },
  ]) {
    await assert.rejects(ask(answer), /malformed answer/, JSON.stringify(answer))
  }
})

test('a typed question over the input limit stops before signing, HTTP, or metering', async () => {
  const question = { type: 'boolean' as const, instructions: 'Is a refund requested?' }
  for (const state of ['x'.repeat(25_000), '決'.repeat(8_000), { rows: Array.from({ length: 3_000 }, () => 'řádek') }]) {
    const effects: string[] = []
    const client = createLedgerDecisionClient({
      ...base,
      requestHeaders: async () => {
        effects.push('sign')
        return {}
      },
      transport: transport(async () => {
        effects.push('http')
        return Response.json({})
      }),
      recordUsage: async () => {
        effects.push('usage')
      },
    })
    await assert.rejects(client.classify({ state, question, usage: typedUsage }), (error: unknown) => {
      assert.ok(error instanceof DecisionInputLimitError)
      assert.equal(error.reason, 'question_bytes')
      return true
    })
    assert.deepEqual(effects, [], 'Oversized input must stop before signing, HTTP, or metering')
  }
})

test('a typed question surfaces a Ledger refusal and honours its caller’s timeout', async () => {
  const question = { type: 'boolean' as const, instructions: 'Is a refund requested?' }
  const refused = createLedgerDecisionClient({
    ...base, transport: transport(async () => Response.json({ error: { code: 'budget_exceeded' } }, { status: 402 })),
  })
  await assert.rejects(refused.classify({ state: 'x', question, usage: typedUsage }), isCreditsExhaustedError)

  const stalled = createLedgerDecisionClient({
    ...base,
    transport: transport((_url, init) => new Promise<Response>((_resolve, reject) => {
      // See the evaluate timeout test above for why the loop is held open.
      const keepAlive = setTimeout(() => undefined, 10_000)
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(keepAlive)
        reject(init.signal?.reason)
      })
    })),
  })
  const startedAt = Date.now()
  await assert.rejects(stalled.classify({ state: 'x', question, usage: typedUsage, timeoutMs: 20 }))
  assert.ok(Date.now() - startedAt < 5_000, 'the caller’s own timeout applies, not the default')
})

import assert from 'node:assert/strict'
import test from 'node:test'

import { createMockLlmServer, MOCK_EMBEDDING_DIMENSIONS } from './server.js'
import { loadScenario, parseScenario } from './scenario.js'

const chatRequest = (body: Record<string, unknown>) => ({
  body: JSON.stringify({
    messages: [{ content: 'go', role: 'user' }],
    model: 'mock-model',
    ...body,
  }),
  headers: { 'content-type': 'application/json' },
  method: 'POST',
})

test('non-stream chat completion returns an OpenAI-shaped response', async () => {
  const server = await createMockLlmServer({ scenario: await loadScenario('simple-answer') })
  try {
    const response = await fetch(`${server.url}/v1/chat/completions`, chatRequest({}))
    assert.equal(response.status, 200)
    const body = await response.json() as {
      choices: Array<{ finish_reason: string; message: { content: string; role: string } }>
      model: string
      usage: { total_tokens: number }
    }
    assert.equal(body.model, 'mock-model')
    assert.equal(body.choices[0]?.message.role, 'assistant')
    assert.ok((body.choices[0]?.message.content.length ?? 0) > 0)
    assert.equal(body.choices[0]?.finish_reason, 'stop')
    assert.equal(body.usage.total_tokens, 74)
  } finally {
    await server.close()
  }
})

test('streaming completion emits SSE chunks, finish reason, usage, and DONE', async () => {
  const server = await createMockLlmServer({ scenario: await loadScenario('simple-answer') })
  try {
    const response = await fetch(
      `${server.url}/v1/chat/completions`,
      chatRequest({ stream: true, stream_options: { include_usage: true } }),
    )
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/)

    const raw = await response.text()
    assert.match(raw, /data: \[DONE\]/)
    const chunks = raw
      .split('\n')
      .filter((line) => line.startsWith('data: ') && !line.includes('[DONE]'))
      .map((line) => JSON.parse(line.slice(6)) as {
        choices: Array<{ delta?: { content?: string }; finish_reason?: string | null }>
        usage?: { total_tokens: number }
      })

    const text = chunks.map((chunk) => chunk.choices[0]?.delta?.content ?? '').join('')
    assert.equal(
      text,
      'This is a deterministic mock answer, streamed in fixed-size chunks.',
    )
    assert.ok(chunks.some((chunk) => chunk.choices[0]?.finish_reason === 'stop'))
    assert.equal(chunks.at(-1)?.usage?.total_tokens, 74)
  } finally {
    await server.close()
  }
})

test('a reasoning turn streams reasoning_content before any text or tool call', async () => {
  const server = await createMockLlmServer({
    scenario: await loadScenario('reasoning-tool-answer'),
  })
  try {
    const response = await fetch(`${server.url}/v1/chat/completions`, chatRequest({ stream: true }))
    const raw = await response.text()
    const chunks = raw
      .split('\n')
      .filter((line) => line.startsWith('data: ') && !line.includes('[DONE]'))
      .map((line) => JSON.parse(line.slice(6)) as {
        choices: Array<{
          delta?: { content?: string; reasoning_content?: string; tool_calls?: unknown[] }
        }>
      })

    const reasoning = chunks
      .map((chunk) => chunk.choices[0]?.delta?.reasoning_content ?? '')
      .join('')
    assert.match(reasoning, /^The question is about this team/)

    // Ordering matters: the thought recorder must see reasoning ahead of the
    // answer text and the tool call it leads to.
    const firstReasoning = chunks.findIndex((c) => c.choices[0]?.delta?.reasoning_content)
    const firstText = chunks.findIndex((c) => c.choices[0]?.delta?.content)
    const firstToolCall = chunks.findIndex((c) => c.choices[0]?.delta?.tool_calls)
    assert.equal(firstReasoning, 0)
    assert.ok(firstReasoning < firstText)
    assert.ok(firstText < firstToolCall)
  } finally {
    await server.close()
  }
})

test('tool-call turn streams function calls and a tool_calls finish reason', async () => {
  const server = await createMockLlmServer({ scenario: await loadScenario('channel-list-tool') })
  try {
    const response = await fetch(
      `${server.url}/v1/chat/completions`,
      chatRequest({ stream: true }),
    )
    const raw = await response.text()
    assert.match(raw, /"tool_calls"/)
    assert.match(raw, /channel_list/)
    assert.match(raw, /"finish_reason":"tool_calls"/)
  } finally {
    await server.close()
  }
})

test('a utility lane uses its scripted response when the request offers no tools', async () => {
  const server = await createMockLlmServer({
    scenario: parseScenario({
      name: 'utility-response',
      turns: [{ text: 'main response' }],
      utility: { text: '{"share":true}' },
    }),
  })
  try {
    const utility = await fetch(`${server.url}/v1/chat/completions`, chatRequest({ tools: [] }))
    const main = await fetch(`${server.url}/v1/chat/completions`, chatRequest({
      tools: [{ function: { name: 'send_message' }, type: 'function' }],
    }))
    const utilityBody = await utility.json() as { choices: Array<{ message: { content: string } }> }
    const mainBody = await main.json() as { choices: Array<{ message: { content: string } }> }
    assert.equal(utilityBody.choices[0]?.message.content, '{"share":true}')
    assert.equal(mainBody.choices[0]?.message.content, 'main response')
  } finally {
    await server.close()
  }
})

test('an explicit fixture phase can select a main-inference scenario', async () => {
  const base = parseScenario({ name: 'base', turns: [{ text: 'base response' }] })
  const alternate = parseScenario({ name: 'alternate', turns: [{ text: 'alternate response' }] })
  let phase = 'base'
  let admittedMessages = 0
  const server = await createMockLlmServer({
    mainScenarioResolver: ({ messages, isMain }) => {
      assert.equal(isMain, true)
      admittedMessages = messages.length
      return phase === 'alternate' ? alternate : undefined
    },
    scenario: base,
  })
  try {
    const request = () => fetch(`${server.url}/v1/chat/completions`, chatRequest({
      tools: [{ function: { name: 'send_message' }, type: 'function' }],
    }))
    const first = await request()
    phase = 'alternate'
    const second = await request()
    const firstBody = await first.json() as { choices: Array<{ message: { content: string } }> }
    const secondBody = await second.json() as { choices: Array<{ message: { content: string } }> }
    assert.equal(firstBody.choices[0]?.message.content, 'base response')
    assert.equal(secondBody.choices[0]?.message.content, 'alternate response')
    assert(admittedMessages > 0, 'the phase fixture can align its script to the actual provider transcript')
  } finally {
    await server.close()
  }
})

test('utility turns are consumed in their declared order', async () => {
  const server = await createMockLlmServer({
    scenario: parseScenario({
      name: 'utility-turns',
      turns: [{ text: 'main response' }],
      utilityTurns: [{ text: '{"share":false}' }, { text: '{"share":true}' }],
    }),
  })
  try {
    const first = await fetch(`${server.url}/v1/chat/completions`, chatRequest({ tools: [] }))
    const second = await fetch(`${server.url}/v1/chat/completions`, chatRequest({ tools: [] }))
    const firstBody = await first.json() as { choices: Array<{ message: { content: string } }> }
    const secondBody = await second.json() as { choices: Array<{ message: { content: string } }> }
    assert.equal(firstBody.choices[0]?.message.content, '{"share":false}')
    assert.equal(secondBody.choices[0]?.message.content, '{"share":true}')
  } finally {
    await server.close()
  }
})

test('scripted failure turns return the scripted HTTP error shape', async () => {
  const server = await createMockLlmServer({ scenario: await loadScenario('rate-limited') })
  try {
    const response = await fetch(`${server.url}/v1/chat/completions`, chatRequest({}))
    assert.equal(response.status, 429)
    const body = await response.json() as {
      error: { code: string; message: string; type: string }
    }
    assert.equal(body.error.type, 'rate_limit_error')
    assert.equal(body.error.code, 'rate_limit_exceeded')
  } finally {
    await server.close()
  }
})

test('embeddings returns deterministic vectors at the pgvector dimension', async () => {
  const server = await createMockLlmServer({ scenario: await loadScenario('simple-answer') })
  try {
    const response = await fetch(`${server.url}/v1/embeddings`, {
      body: JSON.stringify({ input: 'hello' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
    assert.equal(response.status, 200)
    const body = await response.json() as { data: Array<{ embedding: number[] }> }
    assert.equal(body.data[0]?.embedding.length, MOCK_EMBEDDING_DIMENSIONS)
    assert.equal(body.data[0]?.embedding[0], 1)
  } finally {
    await server.close()
  }
})

test('health and models endpoints answer like a provider', async () => {
  const server = await createMockLlmServer({ scenario: await loadScenario('simple-answer') })
  try {
    const health = await fetch(`${server.url}/health`)
    assert.equal(health.status, 200)
    const models = await fetch(`${server.url}/v1/models`)
    const body = await models.json() as { data: Array<{ id: string }> }
    assert.equal(body.data[0]?.id, 'mock-model')

    const missing = await fetch(`${server.url}/nope`)
    assert.equal(missing.status, 404)
  } finally {
    await server.close()
  }
})


test('completion review does not consume a main or utility scenario turn', async () => {
  const server = await createMockLlmServer({ scenario: parseScenario({
    name: 'completion-review', turns: [{ text: 'main' }],
    utilityTurns: [{ text: 'first utility' }, { text: 'second utility' }],
    completionReview: { text: '{"needsFollowUp":true,"reason":"Keep going."}' },
  }) })
  try {
    const reviewed = await fetch(`${server.url}/v1/chat/completions`, chatRequest({
      tools: [], messages: [{ role: 'system', content: '[nessie.follow_up_review.v1]\nReview.' }],
    }))
    const body = await reviewed.json() as { choices: Array<{ message: { content: string } }> }
    assert.equal(JSON.parse(body.choices[0]!.message.content).needsFollowUp, true)
    const ordinary = await fetch(`${server.url}/v1/chat/completions`, chatRequest({ tools: [] }))
    const normal = await ordinary.json() as { choices: Array<{ message: { content: string } }> }
    assert.equal(normal.choices[0]?.message.content, 'first utility')
  } finally { await server.close() }
})

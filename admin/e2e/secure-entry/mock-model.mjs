// A content-keyed, request-recording OpenAI-compatible endpoint for the
// secure-entry proof (the agent-conversations mock is the pattern: same wire
// shape, its own selection rule). It keeps EVERY request body verbatim —
// main turns, the worker's utility judgements, embeddings — because the proof
// is that no canary ever reaches a model, and a model is whatever this
// endpoint is asked.
//
// The script is keyed on the suite's own fixed instruction
// (`secure-entry <page> <url> other=<origin>`), on what the browser verbs
// returned, and on the fill id the card note carries; each scripted call
// carries its step in its tool-call id, so the next turn knows where it is.
import { createServer } from 'node:http'

const FOLLOW_UP_REVIEW_MARKER = '[nessie.follow_up_review.v1]\n'
const BROWSER_TOOLS = [
  'browser_open', 'browser_observe', 'browser_act', 'browser_tabs', 'browser_download',
  'browser_secret_request', 'browser_secret_fill',
]
const MAX_RETRIES = 30

const textOf = (message) => (typeof message?.content === 'string' ? message.content : '')
const parseJson = (raw) => {
  try { return JSON.parse(raw) } catch { return {} }
}
const escapeForPattern = (value) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/** A node's id from an observation line: `  <id> · <role> · <name>[ · value]`. */
export const nodeIdFor = (observation, role, name) => {
  const pattern = new RegExp(`^\\s*(\\d+) · ${escapeForPattern(role)} · ${escapeForPattern(name)}(?: · .*)?$`, 'mu')
  const match = observation.match(pattern)
  return match ? Number(match[1]) : null
}

/** The scripted calls already made, with their results, after message `from`. */
const stepsAfter = (messages, from) => {
  const steps = []
  for (let index = from + 1; index < messages.length; index += 1) {
    const message = messages[index]
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        const step = /^se-(\w+)-(\d+)-/u.exec(call.id ?? '')
        steps.push({
          id: call.id, index: step ? Number(step[2]) : -1, phase: step?.[1] ?? null, name: call.function?.name,
          result: null,
        })
      }
    }
    if (message.role === 'tool') {
      const step = steps.find((candidate) => candidate.id === message.tool_call_id)
      if (step) step.result = textOf(message)
    }
  }
  return steps
}

const latestObservationOf = (steps, accept) =>
  [...steps].reverse().map((step) => step.result).find((result) => typeof result === 'string' && accept(result)) ?? null
const atUrl = (url) => (output) => output.includes(`url: ${url}`) && /· textbox · Password/u.test(output)

/**
 * One scenario's steps for each phase. A step names its tool, builds its
 * arguments from what the browser already returned, may wait (`until`, retried
 * with a fresh observe) and may be skipped (`when`).
 */
const scriptFor = ({ fillId, other, page, url }) => {
  const observeUntil = (accept) => ({ args: () => ({}), name: 'browser_observe', until: accept })
  const fill = (nodeOf) => ({ args: (steps) => ({ fillId, nodeId: nodeOf(steps) }), name: 'browser_secret_fill' })
  const passwordAt = (pageUrl) => (steps) => nodeIdFor(latestObservationOf(steps, atUrl(pageUrl)) ?? '', 'textbox', 'Password')
  const nodeAt = (role, name) => (steps) =>
    nodeIdFor(latestObservationOf(steps, (output) => nodeIdFor(output, role, name) !== null) ?? '', role, name)
  if (!fillId) {
    return [
      { args: () => ({ url }), name: 'browser_open' },
      observeUntil(atUrl(url)),
      { args: (steps) => ({ label: 'Fixture password', nodeId: passwordAt(url)(steps) }), name: 'browser_secret_request' },
    ]
  }
  const prefix = [
    { args: () => ({}), name: 'browser_observe' },
    { args: () => ({ url }), name: 'browser_open', when: (steps) => /No browser is open/u.test(steps[0]?.result ?? '') },
    observeUntil(atUrl(url)),
  ]
  const otherUrl = `${other}/${page}`
  const byPage = {
    get: [
      fill(passwordAt(url)),
      { args: (steps) => ({ action: 'click', nodeId: nodeAt('button', 'Sign in')(steps) }), name: 'browser_act' },
      observeUntil((output) => output.includes('/landing?')),
      { args: () => ({ action: 'list' }), name: 'browser_tabs' },
    ],
    mirror: [
      fill(passwordAt(url)),
      observeUntil((output) => /You typed: (?!nothing yet)/u.test(output)),
      { args: () => ({ action: 'list' }), name: 'browser_tabs' },
    ],
    plain: [
      fill(nodeAt('textbox', 'Username')),
      { args: () => ({ action: 'navigate', url: otherUrl }), name: 'browser_act' },
      observeUntil(atUrl(otherUrl)),
      fill(passwordAt(otherUrl)),
      { args: () => ({ action: 'navigate', url }), name: 'browser_act' },
      observeUntil(atUrl(url)),
      fill(passwordAt(url)),
      { args: () => ({}), name: 'browser_observe' },
      { args: () => ({ action: 'list' }), name: 'browser_tabs' },
      { args: (steps) => ({ nodeId: nodeAt('button', 'Sign in')(steps) }), name: 'browser_download' },
    ],
    show: [
      fill(passwordAt(url)),
      { args: (steps) => ({ action: 'click', nodeId: nodeAt('button', 'Show password')(steps) }), name: 'browser_act' },
      observeUntil((output) => /· textbox · Password · /u.test(output)),
    ],
  }
  return [...prefix, ...byPage[page]]
}

const INSTRUCTION = /secure-entry (plain|show|mirror|get) (https:\/\/\S+) other=(https:\/\/\S+)/gu
const FILL_ID = /fill id ([0-9a-f-]{36})/gu
const lastMatch = (pattern, text) => [...text.matchAll(pattern)].at(-1) ?? null

/** The next main turn: load the browser tools, take the next scripted step, or say it is done. */
export const decideMain = (body) => {
  const messages = Array.isArray(body.messages) ? body.messages : []
  // The conversation holds every earlier page's instruction and card note: the
  // newest instruction is this run's page, and only a note after it is its fill.
  const latestInstructionIndex = messages.findLastIndex((message) =>
    message.role === 'user' && lastMatch(INSTRUCTION, textOf(message)) !== null)
  if (latestInstructionIndex < 0) return { text: 'Nothing to do here.' }
  const instruction = lastMatch(INSTRUCTION, textOf(messages[latestInstructionIndex]))
  // The current-turn context repeats the initiating text after the resolved
  // card's note. Anchor to its conversation occurrence, retaining the newest
  // scenario while allowing the canonical card note between the two copies.
  const instructionIndex = messages.findIndex((message) =>
    message.role === 'user' && lastMatch(INSTRUCTION, textOf(message))?.[0] === instruction[0])
  const [, page, url, other] = instruction
  const noteIndex = messages.findLastIndex((message, index) =>
    index > instructionIndex && lastMatch(FILL_ID, textOf(message)) !== null)
  const fillId = noteIndex >= 0 ? lastMatch(FILL_ID, textOf(messages[noteIndex]))[1] : null
  const phase = fillId ? 'p2' : 'p1'
  const toolNames = (body.tools ?? []).map((tool) => tool?.function?.name ?? tool?.name ?? '')
  if (!BROWSER_TOOLS.every((name) => toolNames.includes(name))) {
    // Operations are loaded through the execution-scoped catalog before they
    // are callable; a continuation is a new execution and loads them again.
    const loads = messages.slice(instructionIndex + 1).filter((message) => (message.tool_calls ?? [])
      .some((call) => call.function?.name === 'tool_catalog')).length
    if (!toolNames.includes('tool_catalog') || loads >= 3) {
      return { text: `The browser tools are not available to this agent: ${toolNames.join(', ')}` }
    }
    return { toolCalls: [{ arguments: { action: 'load', operationIds: BROWSER_TOOLS }, toolName: 'tool_catalog' }] }
  }
  const steps = stepsAfter(messages, Math.max(noteIndex, instructionIndex)).filter((step) => step.phase === phase)
  const script = scriptFor({ fillId, other, page, url })
  for (const [index, step] of script.entries()) {
    const made = steps.filter((candidate) => candidate.index === index)
    if (step.when && !step.when(steps)) continue
    const last = made.at(-1)
    if (last && (!step.until || step.until(last.result ?? ''))) continue
    if (made.length >= MAX_RETRIES) return { text: `Gave up waiting at step ${index} of ${page}.` }
    return {
      toolCalls: [{
        arguments: step.args(steps),
        toolCallId: `se-${phase}-${index}-${made.length}-${Date.now()}`,
        toolName: step.name,
      }],
    }
  }
  return { text: fillId ? `Secure entry on the ${page} page is done.` : 'Asked for the password on the card.' }
}

const decide = (body) => {
  const messages = Array.isArray(body.messages) ? body.messages : []
  const system = messages.filter((message) => message.role === 'system').map(textOf).join('\n')
  if (Array.isArray(body.tools) && body.tools.length > 0) return decideMain(body)
  if (system.startsWith('[nessie.agent_home_suggestions.v1]')) return { text: JSON.stringify({ questions: [] }) }
  const completionCheck = messages[0]?.role === 'system' && textOf(messages[0]).startsWith(FOLLOW_UP_REVIEW_MARKER)
  return { text: completionCheck ? JSON.stringify({ needsFollowUp: false, reason: 'The answer is complete.' }) : '{}' }
}

const openAiToolCalls = (turn, completionId) => (turn.toolCalls ?? []).map((toolCall, index) => ({
  function: { arguments: JSON.stringify(toolCall.arguments), name: toolCall.toolName },
  id: toolCall.toolCallId ?? `${completionId}-call-${index}`,
  type: 'function',
}))

const sendJson = (response, status, body) => {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))
}

const streamCompletion = (response, model, turn, completionId) => {
  response.writeHead(200, { 'cache-control': 'no-cache', 'content-type': 'text/event-stream' })
  const created = Math.floor(Date.now() / 1000)
  const write = (payload) => { response.write(`data: ${JSON.stringify(payload)}\n\n`) }
  const envelope = (choices) => ({ choices, created, id: completionId, model, object: 'chat.completion.chunk' })
  const text = turn.text ?? ''
  if (text) write(envelope([{ delta: { content: text, role: 'assistant' }, finish_reason: null, index: 0 }]))
  for (const [index, call] of openAiToolCalls(turn, completionId).entries()) {
    write(envelope([{ delta: { role: 'assistant', tool_calls: [{ ...call, index }] }, finish_reason: null, index: 0 }]))
  }
  const finish = (turn.toolCalls?.length ?? 0) > 0 ? 'tool_calls' : 'stop'
  write(envelope([{ delta: {}, finish_reason: finish, index: 0 }]))
  write({ ...envelope([]), usage: { completion_tokens: 12, prompt_tokens: 101, total_tokens: 113 } })
  response.write('data: [DONE]\n\n')
  response.end()
}

export const startMockModel = async () => {
  const model = 'mock-model'
  /** Every request body, verbatim, in order. */
  const bodies = []
  let sequence = 0
  const server = createServer((request, response) => {
    void (async () => {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const raw = Buffer.concat(chunks).toString('utf8')
      bodies.push({ path: request.url ?? '', raw })
      const path = (request.url ?? '').replace(/^\/v1(?=\/)/u, '').split('?')[0]
      if (request.method === 'POST' && path === '/chat/completions') {
        const body = parseJson(raw)
        const turn = decide(body)
        sequence += 1
        const completionId = `chatcmpl-secure-entry-${sequence}`
        if (body.stream) return streamCompletion(response, model, turn, completionId)
        const toolCalls = openAiToolCalls(turn, completionId)
        return sendJson(response, 200, {
          choices: [{
            finish_reason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
            index: 0,
            message: { content: turn.text ?? '', role: 'assistant', ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}) },
          }],
          created: Math.floor(Date.now() / 1000), id: completionId, model, object: 'chat.completion',
          usage: { completion_tokens: 12, prompt_tokens: 101, total_tokens: 113 },
        })
      }
      if (request.method === 'POST' && path === '/embeddings') {
        const body = parseJson(raw)
        const inputs = Array.isArray(body.input) ? body.input : [body.input ?? '']
        const { EMBEDDING_DIMENSIONS } = await import('@nessie/schemas')
        const vector = new Array(EMBEDDING_DIMENSIONS).fill(0)
        vector[0] = 1
        return sendJson(response, 200, {
          data: inputs.map((_, index) => ({ embedding: vector, index, object: 'embedding' })),
          model: 'mock-embedding', object: 'list', usage: { prompt_tokens: 1, total_tokens: 1 },
        })
      }
      if (request.method === 'GET' && path === '/models') {
        return sendJson(response, 200, { data: [{ created: 0, id: model, object: 'model', owned_by: 'secure-entry' }], object: 'list' })
      }
      return sendJson(response, 404, { error: { message: `No mock route for ${request.method} ${request.url}` } })
    })().catch((error) => {
      if (response.headersSent) response.end()
      else sendJson(response, 500, { error: { code: 'mock_internal', message: String(error), type: 'server_error' } })
    })
  })
  await new Promise((ready, failed) => {
    server.once('error', failed)
    server.listen(0, '127.0.0.1', ready)
  })
  return {
    bodies: () => bodies.map((entry) => ({ ...entry })),
    close: () => new Promise((done) => { server.close(() => done()) }),
    url: `http://127.0.0.1:${server.address().port}`,
  }
}

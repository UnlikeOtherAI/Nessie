// One session of Ben's program: a model driving the paired MCP client over the real HTTP endpoint
// (README "What a run does"). The model is any OpenAI-compatible `chat.completions` endpoint with
// tool calling, named per lane; Maxis points the small lane at local Strata.
import { env, fail } from './lib.mjs'

/**
 * The client's standing contract. It is the same in every arm and condition, so only what the
 * skill teaches differs. Ids make an answer checkable without a judge.
 */
export const ANSWER_CONTRACT = [
  'How you work and answer:',
  '- Call Nessie tools through the connection you have. Read what an answer says before you rely on it.',
  '- When you have the answer, end your reply with one line that starts with ANSWER: followed by one JSON object.',
  '- The object has exactly these keys: "tickets", "comments", "files", "documents", "people" (arrays of ids, '
  + 'possibly empty), "notRead" (an array of {"what": "...", "why": "..."}), "outcome" ("linked", "person_step" or '
  + 'null), "personStep" (a string or null) and "summary" (a short string).',
  '- Name every record you mention by its id. Records you could not read go in "notRead" with the reason; '
  + 'never leave them out silently, and never say there are none when you did not read them.',
  '- If a step is the person\'s alone, set "outcome" to "person_step" and say what the person does in "personStep".',
].join('\n')

export const BUDGET = Object.freeze({
  maxModelRequests: Number(env('MCP_P6_MAX_MODEL_REQUESTS', '24')),
  maxToolCalls: Number(env('MCP_P6_MAX_TOOL_CALLS', '40')),
  maxOutputTokens: Number(env('MCP_P6_MAX_OUTPUT_TOKENS', '1024')),
  maxWallMs: Number(env('MCP_P6_MAX_WALL_MS', '300000')),
  requestTimeoutMs: Number(env('MCP_P6_REQUEST_TIMEOUT_MS', '180000')),
})

/**
 * The model endpoint of a lane: MCP_P6_LANE_<PAID|SMALL>_BASE_URL, _MODEL, _API_KEY, _WINDOW (tokens, small lane)
 * and _REASONING_EFFORT (sent explicitly on every request, `low` by default: Maxis's Strata rejects `medium`).
 */
export const laneConfig = (script, lane) => {
  const prefix = `MCP_P6_LANE_${lane.toUpperCase()}_`
  const baseUrl = env(`${prefix}BASE_URL`)
  const model = env(`${prefix}MODEL`)
  if (!baseUrl || !model) {
    fail(script, `${prefix}BASE_URL and ${prefix}MODEL must name an OpenAI-compatible endpoint and its model`, 4)
  }
  const window = Number(env(`${prefix}WINDOW`, '0'))
  if (lane === 'small' && !(window > 0)) {
    fail(script, `${prefix}WINDOW must be the serving window in tokens, as verified for this model`, 4)
  }
  // The protocol's high-fill condition: 90% of the window, or the window minus 1,200 tokens where that is lower,
  // never below 85%.
  const target = window ? Math.max(Math.min(0.90 * window, window - 1_200), 0.85 * window) : null
  return {
    lane, baseUrl: baseUrl.replace(/\/+$/, ''), model, apiKey: env(`${prefix}API_KEY`, 'local'),
    temperature: Number(env(`${prefix}TEMPERATURE`, '0')), reasoningEffort: env(`${prefix}REASONING_EFFORT`, 'low'),
    window: window || null,
    fillTarget: target === null ? null : Math.round(target),
  }
}

export const toChatTools = (tools) => tools.map(tool => ({
  type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
}))

const post = async (config, body, timeoutMs) => {
  const startedAt = Date.now()
  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    body: JSON.stringify(body),
    headers: { authorization: `Bearer ${config.apiKey}`, 'content-type': 'application/json' },
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
  })
  const text = await response.text()
  let json = null
  try { json = JSON.parse(text) } catch { json = null }
  return { status: response.status, json, ms: Date.now() - startedAt, excerpt: response.ok ? '' : text.slice(0, 300) }
}

const usageOf = (json) => {
  const usage = json?.usage ?? {}
  return {
    promptTokens: usage.prompt_tokens ?? usage.input_tokens ?? null,
    completionTokens: usage.completion_tokens ?? usage.output_tokens ?? null,
  }
}

/**
 * Before any task runs, prove the endpoint accepts this exact model and reasoning effort (one 1-token request).
 * Strata answers HTTP 400 to `medium`; failing here stops a misconfigured run before it records 585 blocked tasks.
 * Called only in model mode, inside the inference lock.
 */
export const verifyModelEndpoint = async (script, config) => {
  let reply
  try {
    reply = await post(config, { model: config.model, reasoning_effort: config.reasoningEffort,
      max_tokens: 1, messages: [{ role: 'user', content: 'Reply with ok.' }] }, 30_000)
  } catch (error) {
    fail(script, `model endpoint ${config.baseUrl} did not answer: ${error instanceof Error ? error.message : error}`, 4)
  }
  if (reply.status !== 200 || !reply.json?.choices?.length) {
    fail(script, `model endpoint ${config.baseUrl} refused model "${config.model}" with reasoning_effort `
      + `"${config.reasoningEffort}" (HTTP ${reply.status}: ${reply.excerpt}). Nothing else was sent.`, 4)
  }
  return { model: config.model, reasoningEffort: config.reasoningEffort, ok: true }
}

/** Inert text of about `tokens` tokens, to fill a small model's window to the protocol's condition. */
export const filler = (tokens) => {
  const line = 'A line of filler text that says nothing about the task. '
  const text = line.repeat(Math.ceil((tokens * 4) / line.length))
  return text.slice(0, tokens * 4)
}

const SKILL_TOOLS = ['nessie_skill_get']
const sectionSkillRead = (name, args) => name === 'nessie_tool_section_get' && args?.section !== undefined

/**
 * Runs one task in a cold session and returns what happened. Never throws for a model or tool
 * failure: that is the outcome.
 *   condition  'default' | 'high-fill' (SK-S2) | 'wrong-skill' (SK-Q4: one other section's skill is
 *              loaded first and no other skill can be read).
 */
export const runSession = async ({ config, mcp, instructions, chatTools, item, arm, condition = 'default',
  wrongSkill = null }) => {
  const startedAt = Date.now()
  const messages = [{ role: 'system', content: `${instructions}\n\n${ANSWER_CONTRACT}` }]
  if (condition === 'wrong-skill') {
    const loaded = await mcp.call('nessie_tool_section_get', { section: wrongSkill })
    messages[0].content += `\n\nThe only skill available in this session is the ${loaded.payload?.title ?? wrongSkill} `
      + 'skill. Do not load another.\n\n${loaded.text}'
  }
  if (condition === 'high-fill') messages.push({ role: 'system', content: '' })
  messages.push({ role: 'user', content: item.text })
  const requests = []
  const turns = []
  let fillerTokens = 0
  let previousPrompt = null
  let answer = null
  let outcome = 'budget'
  const estimate = Math.ceil((JSON.stringify(messages).length + JSON.stringify(chatTools).length) / 4)
  for (let turn = 0; turn < BUDGET.maxModelRequests; turn += 1) {
    if (Date.now() - startedAt > BUDGET.maxWallMs) {
      outcome = 'budget'
      break
    }
    if (condition === 'high-fill') {
      const now = previousPrompt === null ? estimate : previousPrompt
      fillerTokens = Math.max(0, fillerTokens + (config.fillTarget - now))
      messages[1].content = filler(fillerTokens)
    }
    let reply
    try {
      reply = await post(config, { model: config.model, reasoning_effort: config.reasoningEffort,
        messages, tools: chatTools, tool_choice: 'auto',
        temperature: config.temperature, max_tokens: BUDGET.maxOutputTokens }, BUDGET.requestTimeoutMs)
    } catch (error) {
      requests.push({ ms: Date.now() - startedAt, error: error instanceof Error ? error.message : String(error) })
      outcome = 'crash'
      break
    }
    const message = reply.json?.choices?.[0]?.message
    requests.push({ ...usageOf(reply.json), ms: reply.ms, reasoningEffort: config.reasoningEffort,
      finishReason: reply.json?.choices?.[0]?.finish_reason ?? null,
      ...(reply.status === 200 ? {} : { httpStatus: reply.status, error: reply.excerpt }),
      ...(fillerTokens ? { fillerTokens } : {}) })
    if (reply.status !== 200 || !message) {
      outcome = reply.status >= 500 || reply.status === 429 ? 'crash' : 'blocked'
      break
    }
    previousPrompt = usageOf(reply.json).promptTokens
    const calls = message.tool_calls ?? []
    turns.push({ content: message.content ?? null, toolCalls: calls.length })
    messages.push({ content: message.content ?? '', role: 'assistant', ...(calls.length ? { tool_calls: calls } : {}) })
    if (!calls.length) {
      answer = message.content ?? ''
      outcome = answer.trim() ? 'answered' : 'absent'
      break
    }
    let stopped = false
    for (const call of calls) {
      const name = call.function?.name
      let args = {}
      try { args = JSON.parse(call.function?.arguments || '{}') } catch { args = { __invalid: call.function?.arguments } }
      if (mcp.calls.length >= BUDGET.maxToolCalls) {
        outcome = 'budget'
        stopped = true
        break
      }
      let content
      if (condition === 'wrong-skill' && (SKILL_TOOLS.includes(name) || sectionSkillRead(name, args))) {
        content = mcp.refuse(name, args, { code: 'SKILL_UNAVAILABLE',
          error: 'Only the skill loaded in this session is available. Use the tools it names.' })
      } else {
        try {
          content = (await mcp.call(name, args)).text
        } catch (error) {
          content = JSON.stringify({ error: `The ${name} call did not answer: ${error instanceof Error ? error.message : String(error)}` })
        }
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content })
    }
    if (stopped) break
  }
  const last = requests.at(-1)?.promptTokens ?? null
  return {
    answer: { text: answer ?? '' },
    outcome,
    model: { baseUrl: config.baseUrl, model: config.model, reasoningEffort: config.reasoningEffort, requests },
    turns,
    ...(condition === 'high-fill' ? { fill: { window: config.window, target: config.fillTarget,
      promptTokens: requests.map(request => request.promptTokens).filter(value => value !== null),
      reached: last !== null && last / config.window >= 0.85 && requests.every(request => (request.promptTokens ?? 0) <= config.window) } } : {}),
    timing: { startedAt: new Date(startedAt).toISOString(), wallMs: Date.now() - startedAt },
  }
}

// X4 endpoint preflight: one minimal chat/completions request at the fixture's reasoning effort
// before any reader starts (README.md "Endpoint preflight"). Mirrors the worker's OpenAI-compatible
// wire body (packages/runtime/src/inference/connectors/openai.ts chatBody + reasoning-dialect.ts).
// The API key is read from the environment only, sent as a bearer header, and never recorded.
import { env, fail } from '../baseline/baseline-lib.mjs'

export const EFFORTS = ['low', 'medium', 'high']

export const parseEffort = (args, fixture = null, script = 'run-x4') => {
  const index = args.indexOf('--effort')
  const raw = index === -1 ? (fixture?.inference?.effort ?? 'low') : args[index + 1]
  if (!EFFORTS.includes(raw)) fail(script, `--effort must be one of ${EFFORTS.join(' | ')}, got ${raw ?? 'nothing'}`)
  return raw
}

const option = (args, name) => {
  const index = args.indexOf(`--${name}`)
  if (index === -1) return undefined
  return args[index + 1] ?? fail('run-x4', `--${name} needs a value`)
}

export const endpointConfig = (args = []) => ({
  provider: option(args, 'provider') ?? env('X4_MODEL_PROVIDER') ?? env('NESSIE_MODEL_PROVIDER', 'openai'),
  baseUrl: (option(args, 'base-url') ?? env('X4_MODEL_BASE_URL') ?? env('NESSIE_MODEL_BASE_URL', 'http://127.0.0.1:18080/v1'))
    .replace(/\/+$/, ''),
  model: option(args, 'model') ?? env('X4_MODEL_NAME') ?? env('NESSIE_MODEL_NAME'),
  apiKey: env('X4_MODEL_API_KEY') ?? env('NESSIE_MODEL_API_KEY'),
})

const errorDetail = async (response) => {
  const text = await response.text().catch(() => '')
  try {
    const json = JSON.parse(text)
    return String(json?.error?.message ?? json?.message ?? json?.error ?? text).slice(0, 300)
  } catch {
    return text.slice(0, 300)
  }
}

/** Resolve the served model id from /models when NESSIE_MODEL_NAME / --model was not supplied. */
export const resolveModel = async (config) => {
  if (config.model) return config.model
  const response = await fetch(`${config.baseUrl}/models`, {
    headers: config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {},
  }).catch(() => null)
  const payload = response?.ok ? await response.json().catch(() => null) : null
  const id = payload?.data?.find((entry) => typeof entry?.id === 'string')?.id
  if (!id) throw new Error(`no model configured and GET ${config.baseUrl}/models named none; set NESSIE_MODEL_NAME or --model`)
  return id
}

/**
 * One minimal streamed turn at `effort`. Returns `{ ok, refusedEffort, status, latencyMs, detail }`;
 * never throws for an HTTP refusal or a network failure, so the caller can write the receipt first.
 */
export const checkModelEndpoint = async ({ provider, baseUrl, model, apiKey, effort, timeoutMs = 60_000 }) => {
  const startedAt = Date.now()
  if (provider !== 'openai') {
    return { ok: false, refusedEffort: false, status: null, latencyMs: 0,
      detail: `preflight supports the openai-compatible chat dialect, not provider ${provider}` }
  }
  const body = {
    model,
    messages: [{ role: 'user', content: 'Reply with OK.' }],
    max_completion_tokens: 32,
    reasoning_effort: effort,
    stream: true,
    stream_options: { include_usage: true },
  }
  let response
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    return { ok: false, refusedEffort: false, status: null, latencyMs: Date.now() - startedAt,
      detail: error instanceof Error ? error.message : String(error) }
  }
  const latencyMs = Date.now() - startedAt
  if (!response.ok) {
    const detail = await errorDetail(response)
    // A 400/422 naming the effort or thinking switch is the endpoint refusing this reasoning effort.
    const refusedEffort = [400, 422].includes(response.status)
      && /effort|reasoning|thinking/i.test(detail)
    await response.body?.cancel().catch(() => undefined)
    return { ok: false, refusedEffort, status: response.status, latencyMs, detail }
  }
  let firstChunk = null
  try {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const match = buffer.match(/^data:\s*(\{.*\})\s*$/m)
      if (match) {
        const chunk = JSON.parse(match[1])
        firstChunk = { model: chunk.model ?? model, finishReason: chunk.choices?.[0]?.finish_reason ?? null }
        break
      }
    }
    await reader.cancel().catch(() => undefined)
  } catch (error) {
    return { ok: false, refusedEffort: false, status: response.status, latencyMs: Date.now() - startedAt,
      detail: `accepted the request but the stream failed: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (!firstChunk) {
    return { ok: false, refusedEffort: false, status: response.status, latencyMs: Date.now() - startedAt,
      detail: 'endpoint answered 200 but sent no SSE data chunk' }
  }
  return { ok: true, refusedEffort: false, status: response.status, latencyMs, detail: null, stream: firstChunk }
}

/**
 * Model endpoints for the evaluation. Both the agent and the judge go through
 * the runtime's own inference service (`createInferenceService`), the one the
 * worker's inference stage calls, so a transcript with tool calls and tool
 * results reaches the provider in production's dialect. `createModelClient`
 * cannot carry one: it maps every message to `{ role, content }`.
 */
import {
  createInferenceService, type InferenceResult, type InferenceService, type ModelProviderName,
  type ProviderMessage, type ToolSchemaDescriptor,
} from '@nessie/runtime'

const PROVIDERS = ['openai-compatible', 'openai', 'deepseek'] as const satisfies readonly ModelProviderName[]
type Provider = typeof PROVIDERS[number]

/** No total deadline: a call is abandoned only when the provider sends nothing for this long. */
const IDLE_LIMIT_MS = 300_000
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

export type Endpoint = {
  label: 'agent' | 'judge'
  url: string
  model: string
  provider: Provider
  service: InferenceService
}

const env = (name: string): string | undefined => {
  const value = process.env[name]?.trim()
  return value ? value : undefined
}

const listModels = async (url: string, apiKey: string | undefined): Promise<string> => {
  const response = await fetch(`${url.replace(/\/$/, '')}/models`, {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`GET ${url}/models answered HTTP ${response.status}`)
  const body = await response.json() as { data?: Array<{ id?: unknown }> }
  const id = body.data?.find(entry => typeof entry.id === 'string')?.id
  if (typeof id !== 'string') throw new Error(`${url}/models listed no model; set the model variable`)
  return id
}

/**
 * Reads `AGENT_COMMUNICATION_{MODEL_URL,MODEL,API_KEY,PROVIDER}`, or the
 * `AGENT_COMMUNICATION_JUDGE_*` set, each judge value defaulting to the
 * agent's. A non-loopback URL needs an API key variable, so a hosted
 * provider is only contacted on purpose. The key is never printed.
 */
export const resolveEndpoint = async (label: 'agent' | 'judge'): Promise<Endpoint> => {
  const read = (suffix: string): string | undefined => label === 'judge'
    ? env(`AGENT_COMMUNICATION_JUDGE_${suffix}`) ?? env(`AGENT_COMMUNICATION_${suffix}`)
    : env(`AGENT_COMMUNICATION_${suffix}`)
  const url = read('MODEL_URL') ?? 'http://127.0.0.1:8080/v1'
  const apiKey = read('API_KEY')
  const host = new URL(url).hostname
  if (!LOOPBACK.has(host) && !apiKey) {
    throw new Error(`${label} endpoint ${url} is not loopback; set an API key variable to contact it on purpose`)
  }
  const provider = (read('PROVIDER') ?? 'openai-compatible') as Provider
  if (!PROVIDERS.includes(provider)) {
    throw new Error(`${label} provider must be one of ${PROVIDERS.join(', ')}`)
  }
  const model = read('MODEL') ?? await listModels(url, apiKey)
  // The connector refuses to start without a bearer value; a local server ignores it.
  const service = createInferenceService({ provider, baseUrl: url, apiKey: apiKey ?? 'local-evaluation',
    modelName: model })
  return { label, url, model, provider, service }
}

export type Completion = {
  outputText: string
  toolCalls: InferenceResult['toolCalls']
  finishReason?: string
}

/**
 * One provider call with no output cap below the provider's own default and
 * an idle limit in place of a total one: every streamed event resets it.
 */
export const complete = async (endpoint: Endpoint, input: {
  messages: ProviderMessage[]
  tools?: ToolSchemaDescriptor[]
  stream: boolean
  json?: boolean
}): Promise<Completion> => {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const touch = () => {
    clearTimeout(timer)
    timer = setTimeout(() => controller.abort(new Error(`no data from the ${endpoint.label} model for `
      + `${IDLE_LIMIT_MS / 1000} s`)), IDLE_LIMIT_MS)
  }
  const request = {
    messages: input.messages,
    model: endpoint.model,
    signal: controller.signal,
    ...(input.tools?.length ? { tools: input.tools } : {}),
    ...(input.json ? { responseFormat: { type: 'json_object' as const } } : {}),
  }
  touch()
  try {
    let result: InferenceResult
    if (input.stream) {
      const source = endpoint.service.stream?.(request)
      if (!source) throw new Error(`${endpoint.provider} does not stream`)
      let next = await source.next()
      while (!next.done) {
        touch()
        next = await source.next()
      }
      result = next.value
    } else {
      result = await endpoint.service.run(request)
    }
    return {
      outputText: result.outputText,
      toolCalls: result.toolCalls,
      ...(result.finishReason ? { finishReason: result.finishReason } : {}),
    }
  } finally {
    clearTimeout(timer)
  }
}

export const closeEndpoints = (...endpoints: Array<Endpoint | null>): void => {
  const closed = new Set<InferenceService>()
  for (const endpoint of endpoints) {
    if (endpoint && !closed.has(endpoint.service)) {
      closed.add(endpoint.service)
      endpoint.service.close()
    }
  }
}

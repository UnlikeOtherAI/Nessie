import type { ModelProviderConfig, ProviderConnector } from '../types.js'
import {
  createMessagesConnector,
  type MessagesConnectorOptions,
  type MessagesLane,
} from './anthropic-messages.js'
import { providerHttpError } from './connector-invocations.js'

const DEFAULT_KIMI_MODEL = 'kimi-for-coding'
const DEFAULT_KIMI_BASE_URL = 'https://api.kimi.com/coding'

/**
 * Kimi's Messages endpoint requires max_tokens, while its catalogue currently
 * advertises context_length rather than an output limit. That context capacity
 * is the provider's own accepted protocol maximum, not a Nessie response-length
 * policy. Asked on a direct base URL only; through Ledger the stage reads the
 * catalogue's ceiling instead.
 */
const fetchKimiModelCapability: NonNullable<MessagesLane['discoverCapability']> = async ({
  baseUrl, headers, model,
}) => {
  let response: Response
  try {
    response = await fetch(`${baseUrl}/v1/models`, {
      headers, method: 'GET',
      signal: AbortSignal.timeout(10_000),
    })
  } catch (error) {
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new Error('Kimi model metadata request timed out')
    }
    throw new Error('Kimi model metadata is temporarily unavailable')
  }
  if (!response.ok) {
    throw await providerHttpError({
      ledgerRouted: false,
      operation: 'model metadata',
      provider: 'kimi',
      response,
    })
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new Error('Kimi model metadata response is malformed')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Kimi model metadata response is malformed')
  }
  const data = (body as Record<string, unknown>).data
  if (!Array.isArray(data)) throw new Error('Kimi model metadata response is malformed')
  const row = data.find((entry): entry is Record<string, unknown> =>
    Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry)
    && (entry as Record<string, unknown>).id === model,
  )
  if (!row) throw new Error('Kimi configured model was not found in model metadata')
  const contextLength = typeof row.context_length === 'number' && Number.isInteger(row.context_length) && row.context_length > 0
    ? row.context_length : undefined
  const outputLimit = typeof row.max_output_tokens === 'number' && Number.isInteger(row.max_output_tokens) && row.max_output_tokens > 0
    ? row.max_output_tokens : undefined
  if (contextLength === undefined && outputLimit === undefined) {
    throw new Error('Kimi model metadata response is malformed')
  }
  const protocolOutputLimit = outputLimit ?? contextLength
  return {
    ...(contextLength === undefined ? {} : { maxInputTokens: contextLength }),
    ...(protocolOutputLimit === undefined ? {} : { maxOutputTokens: protocolOutputLimit }),
  }
}

/**
 * Kimi's coding endpoint: the Messages connector with Kimi's base URL. The
 * endpoint is text-only, so a user turn's images are dropped from its payload.
 */
export const createKimiConnector = (
  config: ModelProviderConfig,
  options: MessagesConnectorOptions = {},
): ProviderConnector => createMessagesConnector({
  defaultBaseUrl: DEFAULT_KIMI_BASE_URL,
  defaultModel: DEFAULT_KIMI_MODEL,
  discoverCapability: fetchKimiModelCapability,
  displayName: 'Kimi (for coding)',
  missingKeyMessage: 'KIMI_API_KEY is not set',
  provider: 'kimi',
  supportsVision: false,
}, config, options)

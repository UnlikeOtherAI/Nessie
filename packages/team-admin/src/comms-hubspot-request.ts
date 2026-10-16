import { safeFetch } from '@nessie/runtime'
import { CustomerProviderError } from './comms-customer-provider.js'

export const HUBSPOT_API_VERSION = '2026-09'

/** Shared, bounded, IP-pinned transport for HubSpot CRM and credential exchange. */
export class HubSpotHttpError extends CustomerProviderError {
  constructor(
    public readonly status: number,
    public readonly retryAfterSeconds?: number,
  ) {
    super(
      status === 401 || status === 403 ? 'UNAUTHORIZED' : 'UPSTREAM_ERROR',
      `HubSpot request failed (${status}).`,
      status,
    )
  }
}

const MAX_RESPONSE_BYTES = 1_048_576

const readJson = async (response: Response): Promise<unknown> => {
  const reader = response.body?.getReader()
  if (!reader) throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned an empty response.')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel()
        throw new CustomerProviderError(
          'INVALID_RESPONSE',
          'HubSpot response exceeded the customer page limit.',
        )
      }
      chunks.push(next.value)
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown
  } catch (error) {
    if (error instanceof CustomerProviderError) throw error
    throw new CustomerProviderError('INVALID_RESPONSE', 'HubSpot returned invalid JSON.')
  } finally {
    reader.releaseLock()
  }
}

export const requestHubSpot = async (input: {
  accessToken: string | null
  url: URL
  method?: string
  body?: unknown
  fetchImpl: typeof safeFetch
}): Promise<unknown> => {
  let response: Response
  try {
    response = await input.fetchImpl(
      input.url,
      {
        method: input.method ?? 'GET',
        headers: {
          ...(input.accessToken === null ? {} : { Authorization: `Bearer ${input.accessToken}` }),
          ...(input.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
        signal: AbortSignal.timeout(10000),
      },
      { credentialsPresent: true, maxRedirects: 0 },
    )
  } catch {
    throw new CustomerProviderError('UNAVAILABLE', 'HubSpot is unavailable.')
  }
  if (response.status === 429) {
    throw new HubSpotHttpError(
      429,
      Math.min(60, Math.max(1, Number(response.headers.get('retry-after')) || 5)),
    )
  }
  if (response.status === 401 || response.status === 403) {
    throw new HubSpotHttpError(response.status)
  }
  if (response.status === 404) return null
  if (!response.ok) {
    throw new HubSpotHttpError(response.status)
  }
  return response.status === 204 ? null : readJson(response)
}

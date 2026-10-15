import { COMMS_CONTACT_AGENT_INTERNAL_PATH, type CommsContactAgentRequest } from '@nessie/schemas'

/** One authenticated call to an API replica. A refusal is not retried on another replica. */
export const createClientsIdentityTransport = (input: { origins: readonly string[]; secret: string }) =>
  async (request: CommsContactAgentRequest): Promise<unknown> => {
    if (input.origins.length === 0) throw new Error('Clients identity API is unavailable.')
    let networkError: unknown
    for (const origin of input.origins) {
      try {
        const response = await fetch(new URL(COMMS_CONTACT_AGENT_INTERNAL_PATH, origin), {
          method: 'POST',
          headers: { authorization: `Bearer ${input.secret}`, 'content-type': 'application/json' },
          body: JSON.stringify(request), redirect: 'error', signal: AbortSignal.timeout(20_000),
        })
        const raw = await response.text()
        if (raw.length > 1_048_576) throw new Error('Clients identity API returned too much data.')
        const body: unknown = JSON.parse(raw)
        if (!body || typeof body !== 'object') throw new Error('Clients identity API returned invalid data.')
        const envelope = body as { data?: unknown; error?: { message?: unknown; code?: unknown } }
        if (!response.ok) {
          const message = typeof envelope.error?.message === 'string'
            ? envelope.error.message : 'Clients identity operation was refused.'
          throw new Error(message)
        }
        return envelope.data
      } catch (error) {
        // A connected replica's denial is final. Only a network failure may
        // try another replica. CRM record creation and confirmation have no
        // durable idempotency receipt, so an unknown result must never replay.
        if (!(error instanceof TypeError)) throw error
        if (request.action.operation === 'affiliation_create'
          || request.action.operation === 'affiliation_confirm') {
          throw new Error('CRM result is unknown after a connection failure. Check the CRM before retrying.')
        }
        networkError = error
      }
    }
    throw new Error(networkError ? 'Clients identity API is unreachable.' : 'Clients identity API is unavailable.')
  }

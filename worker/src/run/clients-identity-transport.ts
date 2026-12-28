import { CODE_REVIEWS_CHANGE_TOOL_ID, COMMS_CONTACT_AGENT_INTERNAL_PATH, clientsOutreachActionWrites,
  type CommsContactAgentRequest } from '@nessie/schemas'

/** One authenticated call to an API replica. A refusal is not retried on another replica. */
export const createClientsIdentityTransport = (input: { origins: readonly string[]; secret: string }) =>
  async (request: CommsContactAgentRequest): Promise<unknown> => {
    if (input.origins.length === 0) throw new Error('Clients identity API is unavailable.')
    const management = request.action.operation === 'client_management' ? request.action.management : null
    const exactCreate = management?.tool === 'clients_crm_record_write' && management.input.action === 'create'
      && Boolean(request.toolCallId)
    const managementRead = management && (management.tool === 'clients_crm_read'
      || management.tool === 'clients_crm_profile_read'
      || management.tool === 'clients_crm_watch' && management.input.action !== 'save'
      || management.tool === 'clients_email_account_manage' && management.input.action !== 'account_update'
      || management.tool === 'clients_workspace_read'
      || (management.tool === 'clients_outreach_manage' || management.tool === 'clients_template_manage')
        && !clientsOutreachActionWrites(management.input.action))
    const origins = exactCreate ? [input.origins[0]!, input.origins[1] ?? input.origins[0]!] : input.origins
    let networkError: unknown
    for (const origin of origins) {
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
        // Connected refusals are final. Only an exact receipt-backed create
        // or an idempotent/read operation may reconcile a disconnected response.
        if (!(error instanceof TypeError) && !(error instanceof Error && error.name === 'TimeoutError')) throw error
        if (request.action.operation === 'code_reviews' && request.action.call.tool === CODE_REVIEWS_CHANGE_TOOL_ID) {
          throw new Error('Whether this change was made is unknown after a connection failure. Read the review before retrying.')
        }
        if (request.action.operation === 'affiliation_create'
          || request.action.operation === 'affiliation_confirm' || management && !managementRead && !exactCreate) {
          throw new Error('CRM result is unknown after a connection failure. Check the CRM before retrying.')
        }
        networkError = error
      }
    }
    if (exactCreate) throw new Error('CRM create outcome is unknown after exact-attempt reconciliation. '
      + 'Read back the original record before doing more; do not issue another create or a second attempt key.')
    throw new Error(networkError ? 'Clients identity API is unreachable.' : 'Clients identity API is unavailable.')
  }

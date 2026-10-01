import { McpError, type McpToolCallContinuation, type McpToolResult } from '@nessie/mcp-client'
import { applyMcpRequestIdentity, callInstanceTool, DEEP_CRM_REQUIRED_ROLE_META_KEY,
  isManagedIntegrationCatalogRecord, type ManagedIntegrationCatalogRecord } from '@nessie/mcp-manage'
import {
  classifyUoaExchangeFailure,
  UoaDelegatedIdentityError,
  type DeepCrmMcpIdentityService,
  type OriginalMcpExecution,
} from '@nessie/runtime'
import { DeepCrmApprovalKindSchema, type DeepCrmApprovalKind, type McpTransportConfig } from '@nessie/schemas'

/**
 * The transport every DeepCRM call from the worker takes — an agent's tool
 * call, its approval continuation, a Task follow-up and the six-hourly
 * listing sweep (docs/plans/2026-09-28-deepcrm-agent-tools/identity-and-forwarding.md
 * → "The worker's forwarding dispatch"). The deepwater-ledger-transport twin.
 *
 * The endpoint is the instance-level `NESSIE_DEEPCRM_MCP_URL`, never a URL read
 * from a stored connector; the bearer is Nessie's DeepCRM app key; the signed
 * identity pair comes from the one caller in `@nessie/runtime`; and the
 * transport opts in to the stateless request metadata DeepCRM requires.
 */

/** The instance's DeepCRM endpoint and its caller. `identity` is null without an app key or UOA signer. */
export type DeepCrmConnection = {
  identity: DeepCrmMcpIdentityService | null
  mcpUrl: string
}

/** Is this catalog entry the first-party DeepCRM connector Nessie manages? */
export const isManagedDeepCrmCatalog = (catalog: ManagedIntegrationCatalogRecord): boolean =>
  catalog.name === 'deep-crm' && isManagedIntegrationCatalogRecord(catalog)

/** The transport for one request: the app key, then the signed identity pair for that request. */
export const deepCrmCallTransport = (input: {
  identity: DeepCrmMcpIdentityService
  mcpUrl: string
  /** From `agentToolCallHeaders` or `listCallHeaders`. */
  headers: Record<string, string>
}): McpTransportConfig =>
  applyMcpRequestIdentity(
    { transport: 'http', url: input.mcpUrl, headers: input.identity.appCredentialHeaders(), statelessMcp: true },
    input.headers,
  )

/**
 * Twenty seconds: the searches and queries are bounded by DeepCRM's page caps,
 * and the long-running tools answer with a Task at once.
 */
export const DEEP_CRM_CALL_TIMEOUT_MS = 20_000

/** The one network seam of an agent's DeepCRM call; tests and the real-stack check inject it. */
export type DeepCrmToolCaller = (input: {
  transport: McpTransportConfig
  toolName: string
  args: Record<string, unknown>
  timeoutMs: number
  continuation?: McpToolCallContinuation
  originalExecution: OriginalMcpExecution
  revalidate: () => Promise<void>
}) => Promise<McpToolResult>

export const callDeepCrmTool: DeepCrmToolCaller = (input) => callInstanceTool(input)

/** One `inputRequests` entry DeepCRM sent: which elicitation, and its own words. */
export type DeepCrmInputRequest = {
  kind: DeepCrmApprovalKind
  message: string
  requestedSchema: Record<string, unknown>
  requestState: string
  /**
   * The least team role that may answer an approval, as DeepCRM named it in
   * `params._meta["live.deepcrm/required_role"]`; null for a confirmation,
   * which only the person the run acted for answers.
   */
  requiredRole: 'owner' | 'admin' | null
}

/** What DeepCRM answered, read structurally. */
export type DeepCrmAnswer =
  | { kind: 'complete'; output: string; structured: Record<string, unknown> | null }
  | { kind: 'error'; output: string; code: string | null; structured: Record<string, unknown> | null }
  | { kind: 'input_required'; request: DeepCrmInputRequest }
  /** `input_required` Nessie cannot turn into a card: several keys, an unknown key, no state. */
  | { kind: 'unsupported_input' }

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

/**
 * Who DeepCRM will accept an approval from. A DeepCRM older than the key sends
 * none: `admin` is the floor both roles satisfy, and DeepCRM refuses an
 * admin's continuation of an owner-only change itself. A value this build
 * does not know asks for the most, never the least.
 */
const approvalRequiredRole = (params: Record<string, unknown>): 'owner' | 'admin' => {
  const role = record(params._meta)?.[DEEP_CRM_REQUIRED_ROLE_META_KEY]
  if (role === undefined || role === 'admin') return 'admin'
  return 'owner'
}

/** DeepCRM's structured answer as the model reads it; the text summary when there is none. */
const answerText = (result: McpToolResult): string => {
  if (result.structuredContent) return JSON.stringify(result.structuredContent)
  const texts = result.content.flatMap((item) => {
    const entry = record(item)
    return entry?.type === 'text' && typeof entry.text === 'string' ? [entry.text] : []
  })
  return texts.join('\n')
}

export const readDeepCrmAnswer = (result: McpToolResult): DeepCrmAnswer => {
  if (result.resultType === 'input_required') {
    const entries = Object.entries(result.inputRequests ?? {})
    const [entry] = entries
    if (entries.length !== 1 || !entry || !result.requestState) return { kind: 'unsupported_input' }
    const kind = DeepCrmApprovalKindSchema.safeParse(entry[0])
    const params = record(entry[1].params)
    if (!kind.success || entry[1].method !== 'elicitation/create' || !params) return { kind: 'unsupported_input' }
    return {
      kind: 'input_required',
      request: {
        kind: kind.data,
        message: typeof params.message === 'string' ? params.message : '',
        requestedSchema: record(params.requestedSchema) ?? {},
        requestState: result.requestState,
        requiredRole: kind.data === 'approval' ? approvalRequiredRole(params) : null,
      },
    }
  }
  const structured = result.structuredContent ?? null
  if (result.isError) {
    return {
      kind: 'error',
      output: answerText(result),
      code: typeof structured?.code === 'string' ? structured.code : null,
      structured,
    }
  }
  return { kind: 'complete', output: answerText(result), structured }
}

/**
 * Why a DeepCRM request did not get an answer:
 * - `identity`: UOA refused the person (their sign-in changed, they left the team);
 * - `unavailable`: DeepCRM or UOA could not be reached, timed out or was overloaded;
 * - `fault`: the deployment is misconfigured (UOA or DeepCRM refused Nessie itself).
 */
export type DeepCrmCallFailure = { kind: 'identity' | 'unavailable' | 'fault'; reason: string }

export const classifyDeepCrmCallFailure = (error: unknown): DeepCrmCallFailure => {
  if (error instanceof UoaDelegatedIdentityError) {
    if (error.code !== 'UOA_TOKEN_EXCHANGE_FAILED') return { kind: 'identity', reason: error.message }
    const classified = classifyUoaExchangeFailure(error.exchangeFailure)
    return {
      kind: classified === 'identity' ? 'identity' : classified === 'transient' ? 'unavailable' : 'fault',
      reason: error.message,
    }
  }
  if (error instanceof McpError) {
    const kind = error.kind === 'AUTH' || error.kind === 'PROTOCOL' ? 'fault' : 'unavailable'
    return { kind, reason: error.kind === 'TIMEOUT' ? 'it timed out' : error.message }
  }
  return { kind: 'fault', reason: error instanceof Error ? error.message : String(error) }
}

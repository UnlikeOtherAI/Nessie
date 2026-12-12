import { randomUUID } from 'node:crypto'

import type { McpToolResult } from '@nessie/mcp-client'
import { deepCrmToolArguments, type DeepCrmMcpIdentityService } from '@nessie/runtime'

import { callInstanceTool } from './mcp-instance-call.js'
import { applyMcpRequestIdentity } from './mcp-request-identity.js'

/**
 * DeepCRM reached on a data subject's own act — their signup, its
 * confirmation, their unsubscribe — when no person of the team is signed in
 * behind the call (docs/standards/newsletter-signup-forms.md → "Consent"). It is the
 * person's twin of the API's `createDeepCrmHumanCall`: the same app key and
 * endpoint, a context attesting `actor: "subject"` for the one tool, and no
 * `X-UOA-Delegation`. DeepCRM takes it only for the tools Nessie's app may
 * call this way, in a tenant that already exists.
 */

export class DeepCrmSubjectCallUnavailableError extends Error {
  override readonly name = 'DeepCrmSubjectCallUnavailableError'
}

export type DeepCrmSubjectCall = (tool: string, args: Record<string, unknown>) => Promise<McpToolResult>

/** Twenty seconds, as the worker's other DeepCRM calls: consent is one record's write. */
const SUBJECT_CALL_TIMEOUT_MS = 20_000

export const createDeepCrmSubjectToolCall = (input: {
  /** The team's CRM authority's UOA organisation and team. */
  team: { externalOrgId: string | null; externalTeamId: string | null }
  /** The instance's DeepCRM endpoint and its caller; `identity` is null without an app key or UOA signer. */
  connection: { identity: DeepCrmMcpIdentityService | null; mcpUrl: string }
  /** Tests answer for DeepCRM here. */
  callTool?: typeof callInstanceTool
}): DeepCrmSubjectCall => {
  const { externalOrgId, externalTeamId } = input.team
  if (!externalOrgId || !externalTeamId) {
    throw new DeepCrmSubjectCallUnavailableError('DeepCRM needs a linked UOA organisation and team.')
  }
  const { identity, mcpUrl } = input.connection
  if (!identity) throw new DeepCrmSubjectCallUnavailableError('DeepCRM is not configured on this Nessie instance.')
  const callTool = input.callTool ?? callInstanceTool
  return async (tool, rawArgs) => {
    const args = deepCrmToolArguments(rawArgs)
    const transport = applyMcpRequestIdentity(
      { headers: identity.appCredentialHeaders(), statelessMcp: true, transport: 'http', url: mcpUrl },
      identity.subjectToolCallHeaders({
        args, audience: mcpUrl, org: externalOrgId, requestId: randomUUID(), team: externalTeamId, tool,
      }),
    )
    return callTool({ args, timeoutMs: SUBJECT_CALL_TIMEOUT_MS, toolName: tool, transport })
  }
}

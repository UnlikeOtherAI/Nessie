import { applyMcpRequestIdentity } from './mcp-request-identity.js'
import { callInstanceTool } from './mcp-instance-call.js'
import { classifyUoaExchangeFailure, deepCrmToolArguments, UoaDelegatedIdentityError } from '@nessie/runtime'
import type { McpToolCallContinuation, McpToolResult } from '@nessie/mcp-client'

import { CustomerProviderError } from '@nessie/team-admin'
import type { DeepCrmMcpIdentityService } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

export type DeepCrmHumanViewer = { userId: string; requestId: string; uoaIdentity: UoaSessionIdentity | undefined }
export type DeepCrmHumanConnection = { mcpUrl: string; identity: DeepCrmMcpIdentityService | null }
export type DeepCrmHumanToolCaller = typeof callInstanceTool

const deepCrmCallFailure = (error: unknown): CustomerProviderError => {
  if (error instanceof CustomerProviderError) return error
  if (error instanceof UoaDelegatedIdentityError) {
    const kind = classifyUoaExchangeFailure(error.exchangeFailure)
    if (kind === 'identity') {
      return new CustomerProviderError('UNAUTHORIZED', 'Sign in again to read this team’s DeepCRM customers.')
    }
    if (kind === 'fault') console.error('[comms] DeepCRM delegation exchange refused', error.message)
    return new CustomerProviderError(
      'UNAVAILABLE',
      'DeepCRM access could not be confirmed with UnlikeOtherAI.',
    )
  }
  return new CustomerProviderError('UNAVAILABLE', 'DeepCRM is unavailable.')
}

export type DeepCrmHumanCall = (tool: string, args: Record<string, unknown>,
  continuation?: McpToolCallContinuation) => Promise<McpToolResult>

/** Human-authorized MCP transport shared by Clients reads, editing and CRM sync. */
export const createDeepCrmHumanCall = (input: {
  viewer: DeepCrmHumanViewer
  team: { externalOrgId: string | null; externalTeamId: string | null }
  connection: DeepCrmHumanConnection
  /** The MCP network boundary; API and worker use the same default transport. */
  callTool?: DeepCrmHumanToolCaller
}): DeepCrmHumanCall => {
  const { externalOrgId, externalTeamId } = input.team
  if (!externalOrgId || !externalTeamId) {
    throw new CustomerProviderError(
      'UNAVAILABLE', 'DeepCRM needs a linked UOA organisation and team.',
    )
  }
  const { identity: deepCrmIdentity, mcpUrl } = input.connection
  if (!deepCrmIdentity)
    throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM is not configured on this Nessie instance.')
  const uoa = input.viewer.uoaIdentity
  if (!uoa || uoa.tokenVersion === null || uoa.organizationId !== input.team.externalOrgId) {
    throw new CustomerProviderError(
      'UNAUTHORIZED',
      'Sign in with UnlikeOtherAI to read this team’s DeepCRM customers.',
    )
  }
  const identity = { subject: uoa.subject, tokenVersion: uoa.tokenVersion,
    ...(uoa.assuranceCredentialId ? { assuranceCredentialId: uoa.assuranceCredentialId } : {}) }
  const team = { externalOrgId, externalTeamId }
  return async (toolName, rawArgs, continuation) => {
    try {
      const args = deepCrmToolArguments(rawArgs)
      const transport = applyMcpRequestIdentity(
        {
          transport: 'http',
          url: mcpUrl,
          headers: deepCrmIdentity.appCredentialHeaders(),
          statelessMcp: true,
        },
        await deepCrmIdentity.humanToolCallHeaders({
          identity,
          team,
          audience: mcpUrl,
          tool: toolName,
          args,
          requestId: input.viewer.requestId,
        }),
      )
      const result = await (input.callTool ?? callInstanceTool)({ transport, toolName, args, timeoutMs: 10000,
        ...(continuation ? { continuation } : {}) })
      if (Buffer.byteLength(JSON.stringify(result.structuredContent ?? null)) > 1_048_576) {
        throw new CustomerProviderError(
          'INVALID_RESPONSE',
          'DeepCRM response exceeded the customer page limit.',
        )
      }
      return result
    } catch (error) {
      throw deepCrmCallFailure(error)
    }
  }
}

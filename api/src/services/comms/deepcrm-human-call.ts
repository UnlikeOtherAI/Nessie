import { applyMcpRequestIdentity, callInstanceTool } from '@nessie/mcp-manage'
import type { McpToolCallContinuation, McpToolResult } from '@nessie/mcp-client'
import { classifyUoaExchangeFailure, deepCrmToolArguments, UoaDelegatedIdentityError } from '@nessie/runtime'
import { CustomerProviderError } from './customer-provider.js'
import type { CustomerAuthority, CustomerViewer, DeepCrmConnection } from './customer-provider-resolution.js'

export type DeepCrmHumanCall = (tool: string, args: Record<string, unknown>,
  continuation?: McpToolCallContinuation) => Promise<McpToolResult>

const deepCrmCallFailure = (error: unknown): CustomerProviderError => {
  if (error instanceof CustomerProviderError) return error
  if (error instanceof UoaDelegatedIdentityError) {
    const kind = classifyUoaExchangeFailure(error.exchangeFailure)
    if (kind === 'identity') {
      return new CustomerProviderError('UNAUTHORIZED', 'Sign in again to read this team’s DeepCRM customers.')
    }
    if (kind === 'fault') console.error('[comms] DeepCRM delegation exchange refused', error.message)
    return new CustomerProviderError('UNAVAILABLE', 'DeepCRM access could not be confirmed with UnlikeOtherAI.')
  }
  return new CustomerProviderError('UNAVAILABLE', 'DeepCRM is unavailable.')
}

export const createDeepCrmHumanCall = (input: {
  authority: CustomerAuthority; viewer: CustomerViewer; deepCrm: DeepCrmConnection
}): DeepCrmHumanCall => {
  const { authority } = input
  if (!authority.externalOrgId || !authority.externalTeamId) {
    throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM needs a linked UOA organisation and team.')
  }
  const { identity: deepCrmIdentity, mcpUrl } = input.deepCrm
  if (!deepCrmIdentity) {
    throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM is not configured on this Nessie instance.')
  }
  const uoa = input.viewer.uoaIdentity
  if (!uoa || uoa.tokenVersion === null || uoa.organizationId !== authority.externalOrgId) {
    throw new CustomerProviderError('UNAUTHORIZED', 'Sign in with UnlikeOtherAI to read this team’s DeepCRM customers.')
  }
  const identity = { subject: uoa.subject, tokenVersion: uoa.tokenVersion }
  const team = { externalOrgId: authority.externalOrgId!, externalTeamId: authority.externalTeamId! }
  return async (toolName, rawArgs, continuation) => {
      try {
        const args = deepCrmToolArguments(rawArgs)
        const transport = applyMcpRequestIdentity(
          { transport: 'http', url: mcpUrl, headers: deepCrmIdentity.appCredentialHeaders(), statelessMcp: true },
          await deepCrmIdentity.humanToolCallHeaders({
            identity, team, audience: mcpUrl, tool: toolName, args, requestId: input.viewer.requestId,
          }),
        )
        const result = await callInstanceTool({ transport, toolName, args, timeoutMs: 10000,
          ...(continuation ? { continuation } : {}) })
        if (Buffer.byteLength(JSON.stringify(result.structuredContent ?? null)) > 1_048_576) {
          throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM response exceeded the customer page limit.')
        }
        return result
      } catch (error) {
        throw deepCrmCallFailure(error)
      }
    }
}

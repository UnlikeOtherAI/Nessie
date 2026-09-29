import {
  applyMcpRequestIdentity,
  callInstanceTool,
  type SecretResolver,
} from '@nessie/mcp-manage'
import {
  classifyUoaExchangeFailure,
  deepCrmToolArguments,
  UoaDelegatedIdentityError,
  type DeepCrmMcpIdentityService,
} from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'

import { CustomerProviderError, type CustomerProvider } from './customer-provider.js'
import { createDeepCrmCustomerProvider } from './deepcrm-customer.js'
import { createHubSpotCustomerProvider } from './hubspot-customer.js'

export type CustomerAuthority = {
  provider: 'deepcrm' | 'hubspot'
  organizationId: string
  teamId: string
  externalOrgId: string | null
  externalTeamId: string | null
  connectionRef: string
  objectType: string | null
  displayNameAttribute: string | null
  emailAttribute: string | null
  phoneAttribute: string | null
}

/** Who is reading: the signed-in person and the request they made. */
export type CustomerViewer = {
  userId: string
  uoaIdentity: UoaSessionIdentity | undefined
  requestId: string
}

export const customerViewer = (actor: AuthorizedActionContext, requestId: string): CustomerViewer => ({
  userId: actor.actor.actorId,
  uoaIdentity: actor.actionContext.uoaIdentity,
  requestId,
})

/**
 * The instance's DeepCRM endpoint and its caller identity. `identity` is null
 * when this deployment holds no DeepCRM app key or UOA signer, and every
 * DeepCRM read then answers `UNAVAILABLE`.
 */
export type DeepCrmConnection = {
  mcpUrl: string
  identity: DeepCrmMcpIdentityService | null
}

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

/**
 * A team on DeepCRM needs nothing from its readers but their Nessie sign-in:
 * each call carries Nessie's app key, a delegation UOA mints from the reader's
 * current session for the authority's exact UOA team, and a context attesting
 * that the reader — not an agent — acted (`@nessie/runtime`
 * `deepcrm-mcp-identity`). DeepCRM applies that person's own role, record
 * visibility and redaction to every result.
 */
export const resolveCustomerProvider = async (input: {
  authority: CustomerAuthority
  viewer: CustomerViewer
  secretResolver: SecretResolver
  deepCrm: DeepCrmConnection
}): Promise<CustomerProvider> => {
  const { authority } = input
  if (authority.provider === 'deepcrm' && (!authority.externalOrgId || !authority.externalTeamId)) {
    throw new CustomerProviderError('UNAVAILABLE', 'This CRM scope needs a linked UOA organisation and team.')
  }
  const scope = {
    orgId: authority.externalOrgId ?? authority.organizationId,
    teamId: authority.externalTeamId ?? authority.teamId,
  }
  if (authority.provider === 'hubspot') {
    const accessToken = await input.secretResolver.resolve(authority.connectionRef)
    if (!accessToken) {
      throw new CustomerProviderError('UNAVAILABLE', 'HubSpot needs a working connection.')
    }
    return createHubSpotCustomerProvider({ ...scope, accessToken })
  }
  if (!authority.objectType || !authority.displayNameAttribute) {
    throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM needs its customer schema mapping.')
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
  const team = { externalOrgId: scope.orgId, externalTeamId: scope.teamId }
  return createDeepCrmCustomerProvider({
    ...scope,
    objectType: authority.objectType,
    displayNameAttribute: authority.displayNameAttribute,
    ...(authority.emailAttribute ? { emailAttribute: authority.emailAttribute } : {}),
    ...(authority.phoneAttribute ? { phoneAttribute: authority.phoneAttribute } : {}),
    call: async (toolName, rawArgs) => {
      try {
        const args = deepCrmToolArguments(rawArgs)
        const transport = applyMcpRequestIdentity(
          { transport: 'http', url: mcpUrl, headers: deepCrmIdentity.appCredentialHeaders(), statelessMcp: true },
          await deepCrmIdentity.humanToolCallHeaders({
            identity, team, audience: mcpUrl, tool: toolName, args, requestId: input.viewer.requestId,
          }),
        )
        const result = await callInstanceTool({ transport, toolName, args, timeoutMs: 10000 })
        if (Buffer.byteLength(JSON.stringify(result.structuredContent ?? null)) > 1_048_576) {
          throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM response exceeded the customer page limit.')
        }
        return result
      } catch (error) {
        throw deepCrmCallFailure(error)
      }
    },
  })
}

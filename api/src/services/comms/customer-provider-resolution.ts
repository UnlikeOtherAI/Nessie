import type { SecretResolver } from '@nessie/mcp-manage'
import type { DeepCrmMcpIdentityService } from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'

import { CustomerProviderError, type CustomerProvider } from './customer-provider.js'
import { createDeepCrmCustomerProvider } from './deepcrm-customer.js'
import { createHubSpotCustomerProvider } from './hubspot-customer.js'
import { createHumanDeepCrmCall } from './deepcrm-human-transport.js'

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
  return createDeepCrmCustomerProvider({
    ...scope,
    objectType: authority.objectType,
    displayNameAttribute: authority.displayNameAttribute,
    ...(authority.emailAttribute ? { emailAttribute: authority.emailAttribute } : {}),
    ...(authority.phoneAttribute ? { phoneAttribute: authority.phoneAttribute } : {}),
    call: createHumanDeepCrmCall({
      viewer: input.viewer,
      team: { externalOrgId: scope.orgId, externalTeamId: scope.teamId },
      connection: input.deepCrm,
    }),
  })
}

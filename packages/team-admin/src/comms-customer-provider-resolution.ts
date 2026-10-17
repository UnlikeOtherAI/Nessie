import type { McpToolResult } from '@nessie/mcp-client'

import { CustomerProviderError, type CustomerProvider } from './comms-customer-provider.js'
import { createDeepCrmCustomerProvider } from './comms-deepcrm-customer.js'
import type { DeepCrmObject } from './comms-deepcrm-data.js'
import { createHubSpotCustomerProvider } from './comms-hubspot-customer.js'

/** A team's CRM choice, as `CommsCrmAuthority` stores it. */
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

/** Reads a stored credential reference: the shared MCP secret resolver in the API and the worker. */
export type CustomerSecretResolver = { resolve(ref: string): Promise<string | null> }

/** One DeepCRM tool call, already signed as the one person the caller acts for. */
export type DeepCrmCustomerCall = (tool: string, args: DeepCrmObject) => Promise<McpToolResult>

/**
 * The team's CRM as one facade. HubSpot is read with the team's own token. A
 * team on DeepCRM is read through a transport the caller builds for the exact
 * UOA team, because every DeepCRM call acts for one person: the API's is the
 * signed-in viewer's own (`deepcrm-human-call.ts`), the worker's website chat
 * capture is the widget's CRM identity (`website-chat-crm-capture.ts`). The
 * transport is asked for only once the mapping is known to be usable.
 */
export const customerProviderForAuthority = async (input: {
  authority: CustomerAuthority
  secretResolver: CustomerSecretResolver
  deepCrmCall: (team: { externalOrgId: string; externalTeamId: string }) => DeepCrmCustomerCall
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
    call: input.deepCrmCall({ externalOrgId: scope.orgId, externalTeamId: scope.teamId }),
  })
}

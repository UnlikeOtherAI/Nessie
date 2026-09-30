import type { CrmRecordKind } from '@nessie/schemas'
import type { SecretResolver } from '@nessie/mcp-manage'
import { createDeepCrmHumanCall } from '../deepcrm-human-call.js'
import type { CustomerAuthority, CustomerViewer, DeepCrmConnection } from '../customer-provider-resolution.js'
import { CustomerProviderError } from '../customer-provider.js'
import { createDeepCrmRecordProvider } from './deepcrm.js'
import { createHubSpotRecordProvider } from './hubspot.js'
import { CrmRecordError, type CrmRecordProvider } from './provider.js'

export const resolveCrmRecordProvider = async (input: {
  kind: CrmRecordKind; authority: CustomerAuthority; viewer: CustomerViewer;
  secretResolver: SecretResolver; deepCrm: DeepCrmConnection
}): Promise<CrmRecordProvider> => {
  if (input.authority.provider === 'hubspot') {
    const accessToken = await input.secretResolver.resolve(input.authority.connectionRef)
    if (!accessToken) throw new CustomerProviderError('UNAVAILABLE', 'HubSpot needs reconnection.')
    return createHubSpotRecordProvider({ kind: input.kind, accessToken })
  }
  const objectType = input.kind === 'businesses' ? 'company' : input.authority.objectType
  if (!objectType) throw new CrmRecordError(503, 'CRM_SCHEMA_UNAVAILABLE')
  return createDeepCrmRecordProvider({ objectType, call: createDeepCrmHumanCall({
    viewer: input.viewer,
    team: { externalOrgId: input.authority.externalOrgId, externalTeamId: input.authority.externalTeamId },
    connection: input.deepCrm,
  }),
    protectedFields: [input.authority.displayNameAttribute, input.authority.emailAttribute,
      input.authority.phoneAttribute]
      .filter((value): value is string => Boolean(value)) })
}

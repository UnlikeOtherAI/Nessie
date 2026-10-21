import { ClientProfileMappingSchema, type CrmRecordKind } from '@nessie/schemas'
import type { SecretResolver } from '@nessie/mcp-manage'
import { createDeepCrmHumanCall } from '../deepcrm-human-call.js'
import type { CustomerViewer, DeepCrmConnection } from '../customer-provider-resolution.js'
import { CustomerProviderError, type CustomerAuthority } from '@nessie/team-admin'
import { createDeepCrmAuthorityProvider } from './deepcrm-authority.js'
import { createHubSpotAuthorityProvider } from './hubspot-authority.js'
import { CrmRecordError } from './provider.js'

export type CrmProviderResolution = {
  authority: CustomerAuthority & { profileModel?: unknown }; viewer: CustomerViewer;
  secretResolver: SecretResolver; deepCrm: DeepCrmConnection
}
export const resolveCrmAuthorityProvider = async (input: CrmProviderResolution) => {
  const parsed = ClientProfileMappingSchema.safeParse(input.authority.profileModel)
  const mapping = parsed.success ? parsed.data : null
  if (input.authority.provider === 'hubspot') {
    const accessToken = await input.secretResolver.resolve(input.authority.connectionRef)
    if (!accessToken) throw new CustomerProviderError('UNAVAILABLE', 'HubSpot needs reconnection.')
    return createHubSpotAuthorityProvider({ accessToken, mapping })
  }
  return createDeepCrmAuthorityProvider({ call: createDeepCrmHumanCall({
    viewer: input.viewer,
    team: { externalOrgId: input.authority.externalOrgId, externalTeamId: input.authority.externalTeamId },
    connection: input.deepCrm,
  }), mapping,
    protectedFields: [input.authority.displayNameAttribute, input.authority.emailAttribute,
      input.authority.phoneAttribute].filter((value): value is string => Boolean(value)) })
}
export const resolveCrmRecordProvider = async (input: CrmProviderResolution & {
  kind: CrmRecordKind; objectId?: string
}) => {
  const provider = await resolveCrmAuthorityProvider(input)
  const catalog = await provider.catalog()
  const parsed = ClientProfileMappingSchema.safeParse(input.authority.profileModel)
  const role = input.kind === 'businesses' ? 'business' : 'person'
  const mappedId = parsed.success ? parsed.data.objects[role] : undefined
  const objectId = input.objectId ?? mappedId ?? catalog.objects.find((object) => object.key
    === (input.authority.provider === 'hubspot' ? input.kind === 'businesses' ? 'companies' : 'contacts'
      : input.kind === 'businesses' ? 'company' : input.authority.objectType))?.id
  if (!objectId || (input.kind === 'objects' && !input.objectId)) {
    throw new CrmRecordError(404, 'CRM_OBJECT_NOT_FOUND')
  }
  return provider.record(objectId)
}

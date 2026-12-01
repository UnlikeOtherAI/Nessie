import { ClientProfileMappingSchema, type CrmRecordKind } from '@nessie/schemas'
import type { SecretResolver } from '@nessie/mcp-manage'
import { createDeepCrmHumanCall, createDeepCrmHumanTaskCall } from '@nessie/mcp-manage'
import type { CustomerViewer, DeepCrmConnection } from '../customer-provider-resolution.js'
import { CustomerProviderError, type CustomerAuthority } from '@nessie/team-admin'
import { createDeepCrmAuthorityProvider } from './deepcrm-authority.js'
import { CrmRecordError } from './provider.js'

export type CrmProviderResolution = {
  authority: CustomerAuthority & { profileModel?: unknown }; viewer: CustomerViewer;
  secretResolver: SecretResolver; deepCrm: DeepCrmConnection
}
export const resolveCrmAuthorityProvider = async (input: CrmProviderResolution) => {
  const parsed = ClientProfileMappingSchema.safeParse(input.authority.profileModel)
  const mapping = parsed.success ? parsed.data : null
  if (input.authority.provider !== 'deepcrm') {
    throw new CustomerProviderError('UNAVAILABLE', 'HubSpot is an agent connector, not CRM storage.')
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
    === (input.kind === 'businesses' ? 'company' : input.authority.objectType))?.id
  if (!objectId || (input.kind === 'objects' && !input.objectId)) {
    throw new CrmRecordError(404, 'CRM_OBJECT_NOT_FOUND')
  }
  return provider.record(objectId)
}

/** The person's reads of a DeepCRM Task (a bulk upsert) under this team's authority. */
export const resolveCrmTaskCall = (input: Pick<CrmProviderResolution, 'authority' | 'viewer' | 'deepCrm'>) => {
  if (input.authority.provider !== 'deepcrm') throw new CrmRecordError(409, 'CRM_BULK_UNSUPPORTED')
  return createDeepCrmHumanTaskCall({ viewer: input.viewer, connection: input.deepCrm,
    team: { externalOrgId: input.authority.externalOrgId, externalTeamId: input.authority.externalTeamId } })
}

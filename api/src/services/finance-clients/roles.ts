import { clientFieldValueValid, type CrmRecord, type FinanceClientBinding,
  type FinanceClientRecord, type FinanceClientRole, type ClientProfileMapping } from '@nessie/schemas'
import type { CommsCrmAuthority } from '@prisma/client'
import type { CrmAuthorityCatalog, CrmAuthorityProvider } from '../comms/crm-records/authority-provider.js'
import { CrmRecordError, type CrmProviderSchema } from '../comms/crm-records/provider.js'
import { FinanceClientError } from './errors.js'

export const financeClientObjectId = (role: FinanceClientRole, authority: CommsCrmAuthority,
  mapping: ClientProfileMapping | null, catalog: CrmAuthorityCatalog): string => {
  // The configured role wins exactly. Absent mapped roles never fall back to similarly named objects.
  const id = mapping ? mapping.objects[role] : catalog.objects.find(object =>
    object.key === (role === 'business' ? 'company' : authority.objectType))?.id
  if (!id) throw new FinanceClientError(409, 'unconfigured', 'FINANCE_CLIENT_ROLE_UNCONFIGURED')
  if (mapping?.objects.business && mapping.objects.business === mapping.objects.person)
    throw new FinanceClientError(409, 'schema_mismatch', 'FINANCE_CLIENT_ROLE_AMBIGUOUS')
  if (!catalog.objects.some(object => object.id === id))
    throw new FinanceClientError(409, 'schema_mismatch', 'FINANCE_CLIENT_SCHEMA_MISMATCH')
  return id
}
export const readFinanceClientRole = async (provider: CrmAuthorityProvider, catalog: CrmAuthorityCatalog,
  objectId: string) => {
  const object = catalog.objects.find(item => item.id === objectId)
  const schemaReadFailure = (error: unknown): never => {
    if (error instanceof CrmRecordError && error.status === 404)
      throw new FinanceClientError(409, 'schema_mismatch', 'FINANCE_CLIENT_SCHEMA_MISMATCH')
    throw error
  }
  const records = await provider.record(objectId).catch(schemaReadFailure)
  const schema = await records.schema().catch(schemaReadFailure)
  const name = schema.fields.find(field => field.key === schema.nameField)
  if (!object || schema.objectId !== objectId || schema.objectType !== object.key
    || !name || name.multiple || !['text', 'personal_name'].includes(name.type))
    throw new FinanceClientError(409, 'schema_mismatch', 'FINANCE_CLIENT_SCHEMA_MISMATCH')
  return { object, schema, records }
}
export const projectFinanceClientRecord = (binding: FinanceClientBinding, role: FinanceClientRole,
  schema: CrmProviderSchema, record: CrmRecord): FinanceClientRecord => ({
  reference: { organizationId: binding.organizationId, teamId: binding.teamId, provider: 'deepcrm',
    authorityBindingId: binding.authorityBindingId, nativeObjectId: schema.objectId, nativeRecordId: record.id },
  role, displayName: record.redactedKeys.includes(schema.nameField) ? null : record.displayName,
  contactFields: schema.fields.flatMap(field => {
    const value = record.values[field.key]
    if ((field.type !== 'email' && field.type !== 'phone') || record.redactedKeys.includes(field.key)
      || value == null || !clientFieldValueValid(field, value)) return []
    if (typeof value !== 'string' && !(Array.isArray(value) && value.every(item => typeof item === 'string')))
      return []
    return [{ key: field.key, label: field.label, type: field.type, value: value as string | string[] }]
  }),
  redactedKeys: [...record.redactedKeys], schemaVersion: schema.schemaVersion, recordVersion: record.version,
})

import type { CommsCrmAuthority } from '@prisma/client'
import type { CommsCustomerImportProperty, CommsCustomerKey, CommsCustomerField } from '@nessie/schemas'

export type CustomerImportProperties = { properties: CommsCustomerImportProperty[]; schemaHash: string }

/**
 * The properties whose values, in this order, read as a person's name: the one
 * name property, and for a CRM that keeps a family name apart, that one after
 * it. It is how a staged row is shown to the person before it is added.
 */
export const importNameKeys = (provider: 'deepcrm' | 'hubspot', properties: CommsCustomerImportProperty[]): string[] => {
  const names = properties.filter((property) => property.isName).map((property) => property.key)
  return provider === 'hubspot' && properties.some((property) => property.key === 'lastname')
    ? [...names, 'lastname'] : names
}
/**
 * The same name properties, from the team's CRM choice alone, where no
 * property reading is at hand: DeepCRM's display-name attribute, and HubSpot's
 * first name with the family name after it.
 */
export const importAuthorityNameKeys = (
  authority: Pick<CommsCrmAuthority, 'displayNameAttribute' | 'provider'>,
): string[] => authority.provider === 'hubspot' ? ['firstname', 'lastname']
  : authority.displayNameAttribute ? [authority.displayNameAttribute] : []
export type CustomerImportPropertyOutcome =
  | { state: 'done' }
  | { state: 'input_required' | 'approval_required' | 'denied' | 'blocked'; code: string }

/** Domain-owned provider seam: all calls still use the current human's resolved provider. */
export type CustomerImportProvider = {
  readFields?(recordId: string): Promise<CommsCustomerField[]>
  properties(): Promise<CustomerImportProperties>
  defineTextProperty(input: { key: string; label: string }): Promise<CustomerImportPropertyOutcome>
  createRecord(input: { values: Record<string, unknown>; idempotencyKey: string }): Promise<CommsCustomerKey>
}

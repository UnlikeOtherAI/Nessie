import { randomUUID } from 'node:crypto'
import { OrganizationIdSchema, type AuthorizedActionContext, type CommsCustomerImportMapping, type CommsCustomerImportProperty } from '@nessie/schemas'
import type { CustomerImportSourceRow } from '../src/services/comms/customer-import/parser.js'

export const property = (
  key: string, overrides: Partial<CommsCustomerImportProperty> = {},
): CommsCustomerImportProperty => ({
  key, label: key, type: 'text', providerType: 'text', writable: true, required: false, hasDefault: false,
  multi: false, identity: null, isName: false, options: [], ...overrides,
})
export const properties = () => [property('name', { isName: true, required: true }),
  property('email', { type: 'email', providerType: 'email', identity: 'email' })]
export const mappings: CommsCustomerImportMapping[] = [
  { column: 0, destination: { kind: 'existing', key: 'name' } },
  { column: 1, destination: { kind: 'existing', key: 'email' } },
]
export const row = (ordinal: number, values: CustomerImportSourceRow['values']): CustomerImportSourceRow =>
  ({ ordinal, values, issues: [] })
export const actor = (
  organizationId: string = randomUUID(), userId: string = randomUUID(),
): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: ['member'] }, tenant: { organizationId: OrganizationIdSchema.parse(organizationId) },
  actionContext: { requestId: randomUUID() },
})

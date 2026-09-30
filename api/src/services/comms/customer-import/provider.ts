import type { CommsCustomerImportProperty, CommsCustomerKey, CommsCustomerField } from '@nessie/schemas'

export type CustomerImportProperties = { properties: CommsCustomerImportProperty[]; schemaHash: string }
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

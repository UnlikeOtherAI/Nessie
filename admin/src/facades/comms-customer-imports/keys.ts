/** Owner and organization are part of every private import read identity. */
export const customerImportKeys = {
  receipts: (scope: string, id: string, afterOrdinal: number, limit: number) =>
    ['customer-imports', 'receipts', scope, id, afterOrdinal, limit] as const,
  sources: (scope: string, query: string) => ['customer-imports', 'sources', scope, query] as const,
  /** `mappingHash` is in the key: a new mapping is a new set of people. */
  people: (scope: string, id: string, mappingHash: string) =>
    ['customer-imports', 'people', scope, id, mappingHash] as const,
}

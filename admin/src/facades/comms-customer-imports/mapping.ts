import {
  CommsCustomerImportMappingBodySchema,
  importPropertyTakesSeveralColumns,
  type CommsCustomerImportBatch,
  type CommsCustomerImportMapping,
} from '@nessie/schemas'

/** Structural checks only. Column meaning is proposed by the server's model. */
export const completeImportMappings = (batch: CommsCustomerImportBatch): CommsCustomerImportMapping[] =>
  batch.columns.map((column) => batch.mappings.find((mapping) => mapping.column === column.index)
    ?? { column: column.index, destination: { kind: 'ignore' } })

export const importMappingProblem = (
  batch: CommsCustomerImportBatch,
  mappings: CommsCustomerImportMapping[],
): 'invalid' | 'duplicate' | 'required' | null => {
  if (!CommsCustomerImportMappingBodySchema.safeParse({ mappings }).success) return 'invalid'
  // A person's name may be split over columns (given name, family name); every other property takes one.
  const joined = new Set(batch.properties
    .filter((property) => importPropertyTakesSeveralColumns(property) && !property.multi)
    .map((property) => property.key))
  const destinations = mappings.flatMap(({ destination }) => destination.kind === 'ignore'
    || (destination.kind === 'existing' && joined.has(destination.key)) ? [] : [destination.key])
  if (new Set(destinations).size !== destinations.length) return 'duplicate'
  const existing = new Set(mappings.flatMap(({ destination }) => destination.kind === 'existing' ? [destination.key] : []))
  if (batch.properties.some((property) =>
    (property.isName || (property.required && !property.hasDefault)) && !existing.has(property.key))) return 'required'
  if (mappings.some(({ destination }) => destination.kind === 'existing'
    && !batch.properties.some((property) => property.key === destination.key && property.writable
      && property.type !== 'unsupported'))) return 'invalid'
  return null
}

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

/** A field the CRM needs a column for: the person's name, or a required field with no default. */
export const importPropertyNeeded = (property: CommsCustomerImportBatch['properties'][number]): boolean =>
  property.isName || (property.required && !property.hasDefault)

/** What stops a mapping, in the terms a person fixes it by. */
export type ImportMappingProblem =
  /** No column holds the person's name. */
  | { kind: 'name' }
  /** A field the CRM needs, with no default, has no column. */
  | { kind: 'needed'; field: string }
  /** One field is chosen for two columns. */
  | { kind: 'twice'; field: string }
  /** A new detail has no name yet. */
  | { kind: 'unnamed' }
  /** A field the CRM cannot take from a file: read-only, or of a type it cannot fill. */
  | { kind: 'invalid' }

/** Every problem with a mapping, so the person sees all that is left at once; none means it can be saved. */
export const importMappingProblems = (
  batch: CommsCustomerImportBatch,
  mappings: CommsCustomerImportMapping[],
): ImportMappingProblem[] => {
  const problems: ImportMappingProblem[] = []
  const existing = new Set(mappings.flatMap(({ destination }) => destination.kind === 'existing' ? [destination.key] : []))
  for (const property of batch.properties) {
    if (!importPropertyNeeded(property) || existing.has(property.key)) continue
    problems.push(property.isName ? { kind: 'name' } : { kind: 'needed', field: property.label })
  }
  // A person's name may be split over columns (given name, family name); every other property takes one.
  const joined = new Set(batch.properties
    .filter((property) => importPropertyTakesSeveralColumns(property) && !property.multi)
    .map((property) => property.key))
  const seen = new Set<string>()
  const twice = new Set<string>()
  for (const { destination } of mappings) {
    if (destination.kind === 'ignore' || (destination.kind === 'existing' && joined.has(destination.key))) continue
    if (destination.kind === 'new' && !destination.label.trim()) continue
    if (seen.has(destination.key) && !twice.has(destination.key)) {
      twice.add(destination.key)
      problems.push({ kind: 'twice', field: destination.kind === 'new' ? destination.label.trim()
        : batch.properties.find((property) => property.key === destination.key)?.label ?? destination.key })
    }
    seen.add(destination.key)
  }
  if (mappings.some(({ destination }) => destination.kind === 'new' && !destination.label.trim())) {
    problems.push({ kind: 'unnamed' })
  }
  if (problems.length > 0) return problems
  const unfillable = mappings.some(({ destination }) => destination.kind === 'existing'
    && !batch.properties.some((property) => property.key === destination.key && property.writable
      && property.type !== 'unsupported'))
  return unfillable || !CommsCustomerImportMappingBodySchema.safeParse({ mappings }).success ? [{ kind: 'invalid' }] : []
}

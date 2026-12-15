import type {
  TableChoice, TableColumn, TableColumnDefinition, TableImportMappingEntry, TableImportProposal,
  TableImportProposedColumn, TableImportTypeReason,
} from '@nessie/schemas'
import { COLUMN_TYPES, columnType, typeStorage, type ColumnType } from '../grid/column-types'

// What the import screen sends: each file column the person kept, under the
// name and type they chose, as a new table's column or into a column of the
// table the rows are added to. The server reads the file's headings again and
// refuses a mapping that names one the file does not have.
// docs/plans/2026-11-17-team-databases/interface.md → "6. Import"

/** One file column as step 2 shows it, for a new table. */
export type ImportColumnDraft = {
  source: number
  heading: string
  /** What the file calls the column: its heading, or "Column 3" in the person's language when it has none. */
  label: string
  include: boolean
  name: string
  type: ColumnType
  /** What the server suggested, and why. */
  suggested: ColumnType
  reason: TableImportTypeReason
  samples: string[]
  /** The proposal's key, kept while the name is unchanged. */
  key: string
  proposedName: string
  /** The proposal's options: a Choice's choices, a number's unit and places. */
  options: TableImportProposedColumn['options']
}

/**
 * The proposal as step 2's drafts. A file without a heading row has its
 * columns named by place: `placeName(3)` is "Column 3" in the person's
 * language, which they may still change.
 */
export const draftsFromProposal = (
  proposal: TableImportProposal, placeName: (number: number) => string,
): ImportColumnDraft[] =>
  proposal.columns.map((column) => {
    const type = columnType({ kind: column.kind, options: column.options })
    const byPlace = proposal.firstRowIsHeadings ? null : placeName(column.source + 1)
    return { source: column.source, heading: column.heading, label: byPlace ?? column.heading, include: true,
      name: byPlace ?? column.name, type, suggested: type, reason: column.reason, samples: column.samples,
      key: column.key, proposedName: column.name, options: column.options }
  })

const choicesOf = (draft: ImportColumnDraft): TableChoice[] | null =>
  'choices' in draft.options ? draft.options.choices : null

/** The types a column may become: every type, except Choice when the file gave no list of choices. */
export const typesFor = (draft: ImportColumnDraft): ColumnType[] =>
  COLUMN_TYPES.filter((type) => type !== 'enum' || choicesOf(draft) !== null)

/** A new column from a draft: its name, the type chosen, and the suggestion's options while the kind is kept. */
export const columnDefinition = (draft: ImportColumnDraft): TableColumnDefinition => {
  const name = draft.name.trim()
  const key = name === draft.proposedName.trim() ? { key: draft.key } : {}
  const storage = typeStorage(draft.type)
  const kept = storage.kind === typeStorage(draft.suggested).kind
  switch (storage.kind) {
    case 'text': return { name, ...key, kind: 'text', options: { format: storage.format ?? 'plain' } }
    case 'enum': return { name, ...key, kind: 'enum', options: { choices: choicesOf(draft) ?? [] } }
    case 'integer': return { name, ...key, kind: 'integer',
      ...(kept ? { options: draft.options as { unit?: string } } : {}) }
    case 'decimal': return { name, ...key, kind: 'decimal',
      ...(kept ? { options: draft.options as { unit?: string; scale?: number } } : {}) }
    default: return { name, ...key, kind: storage.kind }
  }
}

/** The mapping for a new table: every included column, in the file's order. */
export const newTableMapping = (drafts: readonly ImportColumnDraft[]): TableImportMappingEntry[] =>
  drafts.filter((draft) => draft.include)
    .map((draft) => ({ source: draft.source, heading: draft.heading, column: columnDefinition(draft) }))

/** Why a draft cannot be sent as it is, per column: a name missing, or one another included column has. */
export const draftProblems = (drafts: readonly ImportColumnDraft[]): Map<number, 'name' | 'repeated'> => {
  const problems = new Map<number, 'name' | 'repeated'>()
  const seen = new Map<string, number>()
  for (const draft of drafts) {
    if (!draft.include) continue
    const name = draft.name.trim().toLocaleLowerCase()
    if (!name) { problems.set(draft.source, 'name'); continue }
    const earlier = seen.get(name)
    if (earlier !== undefined) problems.set(draft.source, 'repeated')
    else seen.set(name, draft.source)
  }
  return problems
}

/** Where one file column goes when rows are added to a table that exists. */
export type ImportTarget = { kind: 'into'; key: string } | { kind: 'skip' } | { kind: 'new' }

/** The file column a table column of the same key or name takes; anything else is not imported until chosen. */
export const defaultTargets = (
  drafts: readonly ImportColumnDraft[], columns: readonly TableColumn[],
): Map<number, ImportTarget> => {
  const targets = new Map<number, ImportTarget>()
  const taken = new Set<string>()
  for (const draft of drafts) {
    const name = draft.name.trim().toLocaleLowerCase()
    const match = columns.find((column) => !taken.has(column.key)
      && (column.key === draft.key || column.name.trim().toLocaleLowerCase() === name))
    if (match) taken.add(match.key)
    targets.set(draft.source, match ? { kind: 'into', key: match.key } : { kind: 'skip' })
  }
  return targets
}

/**
 * How many file columns nothing in the table matched and that are still set
 * to Don't import: the line above the list counts them until each is chosen.
 */
export const unmatchedCount = (
  drafts: readonly ImportColumnDraft[], defaults: ReadonlyMap<number, ImportTarget>,
  targets: ReadonlyMap<number, ImportTarget>,
): number => drafts.filter((draft) => defaults.get(draft.source)?.kind === 'skip'
  && targets.get(draft.source)?.kind === 'skip').length

/** The mapping into a table that exists: matched columns by key, new columns as the file suggests them. */
export const intoTableMapping = (
  drafts: readonly ImportColumnDraft[], targets: ReadonlyMap<number, ImportTarget>,
): TableImportMappingEntry[] => drafts.flatMap((draft): TableImportMappingEntry[] => {
  const target = targets.get(draft.source)
  if (target?.kind === 'into') return [{ source: draft.source, heading: draft.heading, into: target.key }]
  if (target?.kind === 'new') return [{ source: draft.source, heading: draft.heading, column: columnDefinition(draft) }]
  return []
})

/** The file name without its extension: a new table's name until the person changes it. */
export const tableNameFromFile = (fileName: string): string =>
  fileName.replace(/\.(csv|tsv|xlsx)$/i, '').trim().slice(0, 200)

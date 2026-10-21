import type {
  CommsCustomerImportBatch, CommsCustomerImportPerson, CommsImportSources,
} from '@nessie/schemas'

/**
 * What the Add contacts dialog decides, kept pure so the dialog and its tests
 * read the same answer: which ways in and sources a person is offered, who of
 * the people found is ticked, and how a file's columns were read.
 */

/** How the contacts come in: typed one at a time, brought from a file or app, or read out of pasted text. */
export const ADD_WAYS = ['hand', 'import', 'paste'] as const
export type AddWay = (typeof ADD_WAYS)[number]

/** Where an import reads from. */
export const IMPORT_SOURCES = ['file', 'linkedin', 'mailchimp', 'hubspot'] as const
export type ImportSource = (typeof IMPORT_SOURCES)[number]

/**
 * The ways in this server offers. Pasted text is read by a model, so it is
 * offered only where one is configured; a way that cannot work is not drawn.
 */
export const offeredWays = (sources: CommsImportSources | null): AddWay[] =>
  ADD_WAYS.filter((way) => way !== 'paste' || sources?.text.available === true)

/**
 * The sources a person is offered. A file always, and LinkedIn with it, since
 * LinkedIn's own export is a file. Mailchimp needs the server's app. HubSpot is
 * drawn where it has something to say: connected, the team's CRM already, or
 * connected but not this person's to read — and, not connected, only to
 * somebody who can reach the page that connects it.
 */
export const offeredSources = (sources: CommsImportSources | null, canConnectHubSpot: boolean): ImportSource[] =>
  IMPORT_SOURCES.filter((source) => {
    if (source === 'file' || source === 'linkedin') return true
    if (!sources) return false
    if (source === 'mailchimp') return sources.mailchimp.available
    return sources.hubspot.state !== 'not_connected' || canConnectHubSpot
  })

/** One of the team's lists, as a chooser shows it. */
export type ContactList = { count: number; id: string; name: string }

/** Which list the added contacts go into: none, one that exists, or one named now. */
export type ListChoice = { kind: 'none' } | { kind: 'existing'; id: string } | { kind: 'new'; name: string }

/** A new list's name clashes with one the team already has, letter case aside. */
export const newListNameTaken = (lists: ReadonlyArray<Pick<ContactList, 'name'>>, name: string): boolean => {
  const wanted = name.trim().toLocaleLowerCase()
  return wanted.length > 0 && lists.some((list) => list.name.trim().toLocaleLowerCase() === wanted)
}

/** Whether the footer button has a choice it can act on: at least one person, and a new list has a name. */
export const canAdd = (ticked: number, choice: ListChoice): boolean =>
  ticked > 0 && (choice.kind !== 'new' || choice.name.trim().length > 0)

export type FoundPerson = CommsCustomerImportPerson

/** The source rows that will be added: everyone who can be, less those the reader unticked. */
export const tickedOrdinals = (people: readonly FoundPerson[], unticked: ReadonlySet<number>): number[] =>
  people.filter((person) => !person.issue && !unticked.has(person.ordinal)).map((person) => person.ordinal)

/** A plain contains match over everything a row shows, so a search finds what the eye would. */
export const matchesSearch = (person: FoundPerson, query: string): boolean => {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return true
  return [person.name, ...person.details].some((value) => value.toLocaleLowerCase().includes(needle))
}

/** How many people one screenful draws; five thousand rows are reached by search or "Show more". */
export const REVIEW_PAGE = 200

export type ColumnsUsed = {
  /** The source's columns nothing is taken from, by position, with the heading each carries. */
  unused: Array<{ header: string; index: number }>
  /** Each field the people get, with the columns it is read from, in column order. */
  used: Array<{ columns: Array<{ header: string; index: number }>; field: string }>
}

/**
 * How the source's columns were read, for a reader to check before thousands
 * of rows go in: which field comes from which column, and which columns are
 * left behind. A name joined from two columns reads as one field.
 */
export const columnsUsed = (
  batch: Pick<CommsCustomerImportBatch, 'columns' | 'mappings' | 'properties'>,
): ColumnsUsed => {
  const heading = (index: number) => ({ header: batch.columns.find((column) => column.index === index)?.header ?? '', index })
  const used: ColumnsUsed['used'] = []
  const byKey = new Map<string, ColumnsUsed['used'][number]>()
  const unused: ColumnsUsed['unused'] = []
  for (const mapping of [...batch.mappings].sort((a, b) => a.column - b.column)) {
    const { destination } = mapping
    if (destination.kind === 'ignore') {
      unused.push(heading(mapping.column))
      continue
    }
    const field = destination.kind === 'new' ? destination.label
      : batch.properties.find((property) => property.key === destination.key)?.label ?? destination.key
    let entry = byKey.get(destination.key)
    if (!entry) {
      entry = { columns: [], field }
      byKey.set(destination.key, entry)
      used.push(entry)
    }
    entry.columns.push(heading(mapping.column))
  }
  return { unused, used }
}

/** What an import's outcome comes to, in the three numbers a person is told. */
export const importOutcome = (batch: Pick<CommsCustomerImportBatch, 'counts' | 'existingRows'>) => {
  const { counts } = batch
  return {
    added: counts.imported,
    /** People the CRM already held: not added again, and in the list all the same. */
    existing: batch.existingRows,
    /** Everything else that was chosen and is not in: refused, failed, uncertain, repeated, or not reached. */
    notAdded: Math.max(0, counts.total - counts.imported - batch.existingRows),
  }
}

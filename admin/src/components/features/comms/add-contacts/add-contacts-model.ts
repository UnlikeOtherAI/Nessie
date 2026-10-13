/**
 * What the Add contacts dialog works with, kept pure so the dialog, the
 * fixture and the tests read the same answer: the three ways in, the four
 * import sources, the people a reading found, and how many of them are ticked.
 */

/** How the contacts come in: typed one at a time, brought from a file or app, or read out of pasted text. */
export const ADD_WAYS = ['hand', 'import', 'paste'] as const
export type AddWay = (typeof ADD_WAYS)[number]

/** Where an import reads from. LinkedIn is a file too, with the steps to get it. */
export const IMPORT_SOURCES = ['file', 'linkedin', 'mailchimp', 'hubspot'] as const
export type ImportSource = (typeof IMPORT_SOURCES)[number]

/** Where the bulk ways are: choosing what to read, reading it, checking the people, adding them, done. */
export const ADD_STEPS = ['choose', 'reading', 'review', 'adding', 'done'] as const
export type AddStep = (typeof ADD_STEPS)[number]

/** One person a reading found, before anything is added. */
export type FoundPerson = {
  company?: string | undefined
  email?: string | undefined
  /** Already one of the team's contacts: adding again would duplicate them, so they start unticked. */
  existing?: boolean | undefined
  id: string
  name: string
  phone?: string | undefined
}

/** What a reading produced: the people, where they came from, and what it could not use. */
export type FoundPeople = {
  /** How the file's columns were read, for a reader to check before 5,000 rows go in; absent for text and apps. */
  columns?: ReadonlyArray<{ field: string; header: string }> | undefined
  /** Rows with no name, email or phone, left out before the review. */
  dropped: number
  people: FoundPerson[]
  /** What the people were read from, in the reader's words: a file name, an audience, "the text". */
  sourceLabel: string
}

/** A person's own set of contacts for one purpose. */
export type ContactList = { count: number; id: string; name: string }

/** Which list the added contacts go into: none, one that exists, or one named now. */
export type ListChoice = { kind: 'none' } | { kind: 'existing'; id: string } | { kind: 'new'; name: string }

/** What an add run reports while it runs and when it ends. */
export type AddProgress = { added: number; failed: number; total: number }

/** The people the reader has not unticked, in the order they were found. */
export const tickedPeople = (people: readonly FoundPerson[], unticked: ReadonlySet<string>): FoundPerson[] =>
  people.filter((person) => !unticked.has(person.id))

/** Those who start unticked: anyone who is already a contact. */
export const initialUnticked = (people: readonly FoundPerson[]): Set<string> =>
  new Set(people.filter((person) => person.existing).map((person) => person.id))

/** A plain contains match over everything a row shows, so a search finds what the eye would. */
export const matchesSearch = (person: FoundPerson, query: string): boolean => {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return true
  return [person.name, person.company, person.email, person.phone]
    .some((value) => value?.toLocaleLowerCase().includes(needle))
}

/** The one line a row says under the name: company, email and phone, whichever exist. */
export const personDetails = (person: FoundPerson): string[] =>
  [person.company, person.email, person.phone].filter((value): value is string => Boolean(value))

/** Whether the footer button has a choice it can act on: at least one person, and a new list has a name. */
export const canAdd = (ticked: number, choice: ListChoice): boolean =>
  ticked > 0 && (choice.kind !== 'new' || choice.name.trim().length > 0)

/** A new list's name clashes with one the person already has, letter case aside. */
export const newListNameTaken = (lists: ReadonlyArray<Pick<ContactList, 'name'>>, name: string): boolean => {
  const wanted = name.trim().toLocaleLowerCase()
  return wanted.length > 0 && lists.some((list) => list.name.trim().toLocaleLowerCase() === wanted)
}

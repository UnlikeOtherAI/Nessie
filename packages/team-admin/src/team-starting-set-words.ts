/**
 * The names a family's starting set is created with, in its creator's
 * language. They are ordinary names: the family renames any of them, and no
 * code finds anything by them (`@nessie/schemas` `team-starting-set.ts`).
 * The family interface is published in British English and Czech, so any
 * other language gets the English names.
 */
export type StartingSetWords = {
  /** The family chat when the family's own name is not known. */
  family: string
  toDo: string
  toDoColumn: string
  done: string
  shopping: string
  toGet: string
  got: string
  parents: string
  notes: string
}

export const STARTING_SET_WORDS = {
  'en-GB': {
    family: 'Family',
    toDo: 'To do',
    toDoColumn: 'To do',
    done: 'Done',
    shopping: 'Shopping',
    toGet: 'To get',
    got: 'Got',
    parents: 'Parents',
    notes: 'Family notes',
  },
  cs: {
    family: 'Rodina',
    toDo: 'Úkoly',
    toDoColumn: 'Udělat',
    done: 'Hotovo',
    shopping: 'Nákup',
    toGet: 'Koupit',
    got: 'Koupeno',
    parents: 'Rodiče',
    notes: 'Rodinné poznámky',
  },
} as const satisfies Record<string, StartingSetWords>

export type StartingSetLanguage = keyof typeof STARTING_SET_WORDS

export const startingSetLanguage = (language: string | null | undefined): StartingSetLanguage =>
  language === 'cs' ? 'cs' : 'en-GB'

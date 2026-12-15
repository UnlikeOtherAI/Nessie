import type { TableRefusal, TableRefusalCode } from '@nessie/schemas'

/**
 * A refusal in the one shape every surface shares. Routes map `code` to a
 * status; tools return `refusal` as the result; the interface maps `code` to
 * its own sentence. `message` is fixed text: it never carries a connection
 * address, a password or a value from the database.
 */
export class TeamDataRefusalError extends Error {
  readonly refusal: TableRefusal

  constructor(refusal: TableRefusal, options?: { cause?: unknown }) {
    super(refusal.message, options)
    this.name = 'TeamDataRefusalError'
    this.refusal = refusal
  }

  get code(): TableRefusalCode {
    return this.refusal.code
  }
}

export const isTeamDataRefusal = (error: unknown, code?: TableRefusalCode): error is TeamDataRefusalError =>
  error instanceof TeamDataRefusalError && (code === undefined || error.code === code)

const DATABASE_MESSAGES = {
  database_being_created: 'The team\'s database is being created. Call again in a few seconds.',
  database_unavailable: 'The team\'s database could not be created or opened. A person can try again from Tables.',
  database_moving: 'The team\'s database is being moved. Reading works; writing will again in a few minutes.',
  busy: 'Tables are busy right now. Try again in a few seconds.',
  not_available: 'That table does not exist or is not available to you.',
  query_too_slow: 'That query took longer than 10 seconds. Narrow the filter and try again.',
} as const satisfies Partial<Record<TableRefusalCode, string>>

/** The refusals the storage layer itself answers with, each with its fixed sentence. */
export const teamDatabaseRefusal = (
  code: keyof typeof DATABASE_MESSAGES,
  options?: { cause?: unknown },
): TeamDataRefusalError => new TeamDataRefusalError({ code, path: '', message: DATABASE_MESSAGES[code] }, options)

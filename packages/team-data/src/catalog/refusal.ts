import type { TableRefusal, TableRefusalCode } from '@nessie/schemas'

import { TeamDataRefusalError, teamDatabaseRefusal } from '../errors.js'

// The refusals tables, columns and rows answer with, in the one shape every
// surface shares. A message is a sentence a person or a model can act on; it
// never carries a value read from the database beyond `examples`.

type RefusalExtra = Pick<TableRefusal, 'alternatives' | 'count' | 'examples' | 'rowIds'>

export const tableRefusal = (
  code: TableRefusalCode, path: string, message: string, extra: RefusalExtra = {},
): TableRefusal => ({ code, path, message, ...extra })

export const refuse = (
  code: TableRefusalCode, path: string, message: string, extra: RefusalExtra = {},
): TeamDataRefusalError => new TeamDataRefusalError(tableRefusal(code, path, message, extra))

/** Missing, deleted, or not the viewer's to read: one answer for all three. */
export const notAvailable = (): TeamDataRefusalError => teamDatabaseRefusal('not_available')

/** A JSON pointer segment, escaped per RFC 6901. */
export const pointer = (...segments: Array<string | number>): string =>
  segments.map((segment) => `/${String(segment).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('')

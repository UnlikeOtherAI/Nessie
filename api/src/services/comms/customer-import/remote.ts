import type { AuthorizedActionContext } from '@nessie/schemas'
import type { CustomerImportRemote } from './staging.js'

/**
 * Another service an import reads people from (Mailchimp, LinkedIn, the
 * team's HubSpot). Each is the same three calls, so the importer stages every
 * one as a table and knows nothing else about it. A source refuses with
 * `CustomerImportError`; it never returns a partial page.
 */
export type RemoteContactSource = {
  /**
   * What the table's columns are called, the source's own key for each, and
   * where the first page starts. A null cursor means there is nothing to read.
   */
  open(): Promise<{ label: string | null; headers: string[]; fields: string[]; cursor: string | null }>
  /** One page of people, each a value per field; a null cursor ends the read. */
  page(input: { cursor: string; fields: string[] }): Promise<{
    rows: Array<Array<string | null>>; cursor: string | null
  }>
  /** The read is over: erase whatever was held for it. Safe to call twice. */
  close(): Promise<void>
}

export type RemoteSourceRef = Pick<CustomerImportRemote, 'kind' | 'sessionId' | 'target'>

/**
 * Resolves a source as the person who asks, for the team the import is for.
 * It is called again for every page, so a sign-in that ended or a standing
 * that was taken away stops the read at the next page.
 */
export type RemoteSourceFor = (
  actor: AuthorizedActionContext, teamId: string, ref: RemoteSourceRef,
) => Promise<RemoteContactSource>

/** How long one request spends reading pages before it answers with what it has. */
export const REMOTE_READ_BUDGET_MS = 20_000

import { COMMS_CUSTOMER_IMPORT_LIMITS, type AuthorizedActionContext } from '@nessie/schemas'
import type { CustomerImportDeps } from './deps.js'
import { CustomerImportError } from './errors.js'
import { REMOTE_READ_BUDGET_MS } from './remote.js'
import { remoteCell, remoteSourceOf, REMOTE_SHEET } from './source-staging.js'
import { openImportStaging } from './staging.js'
import { assertImportEditable, renewCustomerImportLease, saveCustomerImport, withCustomerImportLease } from './store.js'
import { readCustomerImport } from './view.js'

/**
 * Reads the next pages of another service into the staged table, for as long
 * as one request may reasonably take, and answers with how far it got. The
 * person's open dialog asks again until the source has no more; nothing reads
 * unattended, and a request cut short loses only the pages it had not saved.
 *
 * A source that outgrows the importer's row limit is refused whole rather
 * than cut: an import of the first ten thousand of somebody's audience would
 * look complete and not be.
 */
export const continueCustomerImportRead = async (
  deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string,
) => {
  await withCustomerImportLease(deps, actor, id, async ({ batch, leaseToken }) => {
    assertImportEditable(batch)
    const stage = openImportStaging(deps.encryption, batch)
    const { remote } = stage
    if (!remote?.cursor) return
    const sheet = stage.workbook.find((entry) => entry.name === REMOTE_SHEET)
    if (!sheet) throw new CustomerImportError(409, 'IMPORT_STAGING_INVALID', 'The staged source cannot be read safely. Start a new import.')
    const source = await remoteSourceOf(deps, actor, batch.teamId, remote)
    const deadline = Date.now() + REMOTE_READ_BUDGET_MS
    let cursor: string | null = remote.cursor
    let ordinal = sheet.rows.at(-1)?.ordinal ?? 1
    while (cursor !== null && Date.now() < deadline) {
      const page = await source.page({ cursor, fields: remote.fields })
      if (page.cursor !== null && page.cursor === cursor) {
        throw new CustomerImportError(502, 'IMPORT_REMOTE_FAILED', 'The source repeated a page. Start again.')
      }
      for (const values of page.rows) {
        if (sheet.rows.length > COMMS_CUSTOMER_IMPORT_LIMITS.rows) {
          await source.close()
          throw new CustomerImportError(400, 'IMPORT_REMOTE_TOO_LARGE', 'The source holds more people than one import takes. Choose a smaller list.')
        }
        ordinal += 1
        const cells = remote.fields.map((_, column) => remoteCell(values[column] ?? null))
        sheet.rows.push({
          ordinal, values: cells.map((cell) => cell.value),
          // A value too long to stage is never cut to fit: its row says so instead.
          issues: cells.flatMap((cell, column) => cell.tooLong ? [{ column, code: 'CELL_ERROR' as const }] : []),
        })
      }
      cursor = page.cursor
      await renewCustomerImportLease(deps, id, leaseToken)
    }
    if (JSON.stringify(sheet).length > COMMS_CUSTOMER_IMPORT_LIMITS.expandedBytes) {
      await source.close()
      throw new CustomerImportError(400, 'IMPORT_REMOTE_TOO_LARGE', 'The source holds more than one import takes. Choose a smaller list.')
    }
    if (cursor === null) await source.close()
    stage.remote = { ...remote, cursor }
    await saveCustomerImport(deps, batch, leaseToken, stage, { state: cursor === null ? 'source' : 'reading' })
  })
  return readCustomerImport(deps, actor, id)
}

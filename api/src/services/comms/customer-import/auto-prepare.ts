import type { AuthorizedActionContext, CommsCustomerImportChoice, CommsCustomerImportSelection } from '@nessie/schemas'
import { CustomerImportError } from './errors.js'
import type { CustomerImportDeps } from './deps.js'
import type { CustomerImportWorkbook } from './parser.js'
import { assertImportRead, mapCustomerImport, previewCustomerImport, validateCustomerImport } from './preparation.js'
import { openImportStaging, selectedImportRows } from './staging.js'
import { assertImportEditable, loadCustomerImport, saveCustomerImport, withCustomerImportLease } from './store.js'
import { readCustomerImport } from './view.js'

const filled = (value: unknown): boolean => value !== null && value !== '' && !(typeof value === 'string' && !value.trim())

/**
 * The worksheet and header row a person would point at: the first sheet with
 * a heading and something under it. A heading is the first row holding two
 * values or more — an export's preamble of notes is one cell a line — or, in a
 * one-column table, the first row holding any. Counting cells is all this
 * does; what a heading means stays the mapping's question.
 */
export const detectImportSelection = (workbook: CustomerImportWorkbook): CommsCustomerImportSelection | null => {
  for (const sheet of workbook) {
    const count = (row: (typeof sheet.rows)[number]) => row.values.filter(filled).length
    const header = sheet.rows.find((row) => count(row) >= 2) ?? sheet.rows.find((row) => count(row) >= 1)
    if (header && sheet.rows.some((row) => row.ordinal > header.ordinal && count(row) >= 1)) {
      return { sheet: sheet.name, headerRow: header.ordinal }
    }
  }
  return null
}

/**
 * From a staged table to people a person can check, in one call: choose the
 * sheet and heading, ask for a column mapping, and when that mapping is whole,
 * save it and check every row. Each step is the one the person could take by
 * hand, with the same guards; where the mapping cannot be completed for them
 * the batch simply stays at the mapping step, with nothing lost.
 */
export const prepareCustomerImport = async (deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string) => {
  const { batch } = await loadCustomerImport(deps, actor, id)
  assertImportEditable(batch)
  const stage = openImportStaging(deps.encryption, batch)
  assertImportRead(stage)
  const selection = stage.selection ?? detectImportSelection(stage.workbook)
  if (!selection) throw new CustomerImportError(400, 'EMPTY_SELECTION', 'The source has no rows under a heading.')
  const proposed = await previewCustomerImport(deps, actor, id, selection)
  if (proposed.suggestion.state !== 'suggested') return proposed
  try {
    await mapCustomerImport(deps, actor, id, proposed.mappings)
  } catch (error) {
    // A proposal the CRM's own rules refuse (a required property left unmapped) is the person's to finish.
    if (error instanceof CustomerImportError && error.status === 400) return readCustomerImport(deps, actor, id)
    throw error
  }
  return validateCustomerImport(deps, actor, id)
}

/**
 * Which rows are added and the list they join, as the person left the review.
 * It names source rows only, so it can be saved as often as they change their
 * mind, up to the first write.
 */
export const chooseCustomerImportPeople = async (
  deps: CustomerImportDeps, actor: AuthorizedActionContext, id: string, choice: CommsCustomerImportChoice,
) => {
  await withCustomerImportLease(deps, actor, id, async ({ batch, leaseToken }) => {
    assertImportEditable(batch)
    const stage = openImportStaging(deps.encryption, batch)
    assertImportRead(stage)
    const rows = selectedImportRows(stage)
    let included: number[] | null = null
    if (choice.includedOrdinals) {
      const known = new Set(rows.map((row) => row.ordinal))
      included = [...new Set(choice.includedOrdinals)].sort((a, b) => a - b)
      if (included.some((ordinal) => !known.has(ordinal))) {
        throw new CustomerImportError(400, 'INVALID_CHOICE', 'Choose rows of this import.')
      }
    }
    if (choice.listId) {
      // A list of another team, or one that is gone, answers as a missing one.
      const list = await deps.prisma.commsContactList.findFirst({
        where: { id: choice.listId, organizationId: batch.organizationId, teamId: batch.teamId }, select: { id: true },
      })
      if (!list) throw new CustomerImportError(404, 'CONTACT_LIST_NOT_FOUND', 'Contact list not found.')
    }
    stage.included = included
    await saveCustomerImport(deps, batch, leaseToken, stage, {
      totalRows: included ? included.length : rows.length, contactListId: choice.listId,
    })
  })
  return readCustomerImport(deps, actor, id)
}

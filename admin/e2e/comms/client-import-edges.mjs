import { clientImportFixture } from './client-import-fixture.mjs'
import {
  assert, called, executes, field, fill, openAdd, readFile, reviewTitle, shot, words,
} from './client-import-steps.mjs'

/**
 * The edges of an import, where nothing may be written or shown by mistake: a
 * saved document the CRM team may not see, a property the CRM will not make
 * unasked, receipts past one page of the API, a CRM that stops answering
 * part-way, staging that has expired, and a right that is lost mid-read.
 */
export const walkImportEdges = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const copy = words()
  const { add, imp } = copy
  const addButton = (dialog, count) =>
    dialog.getByRole('button', { name: fill(add.review.add_other, { shown: String(count) }), exact: true })
  const done = (dialog, count) =>
    dialog.getByRole('heading', { name: fill(add.done.title_other, { shown: String(count) }), exact: true })

  // The saved version is pinned exactly. A disclosure refusal stages nothing, and a
  // property the CRM wants a say in is named without a single row being written.
  const saved = clientImportFixture(createCommsFixtures)
  const document = await createPage(browser, saved, 1440, 900)
  try {
    const dialog = await openAdd(document.page, adminUrl)
    await dialog.getByRole('tab', { name: add.ways.import, exact: true }).click()
    await dialog.getByRole('button', { name: add.file.fromDocuments, exact: true }).click()
    await field(dialog, imp.document).selectOption(saved.source.versionId)
    // The one line under the choice says when it was saved; later edits are not part of it.
    await dialog.getByText(imp.saved.split('{{time}}')[1].trim(), { exact: false }).waitFor()
    await shot(document.page, shots, 'saved-document')
    saved.refuseDisclosure(true)
    await dialog.getByRole('button', { name: add.continue, exact: true }).click()
    await dialog.getByText(imp.errors.disclosure, { exact: true }).waitFor()
    assert(!saved.batch, 'A private-source refusal staged the source')
    saved.refuseDisclosure(false)
    await dialog.getByRole('button', { name: add.continue, exact: true }).click()
    await dialog.getByRole('heading', { name: reviewTitle(copy, 8, 'clients.xlsx'), exact: true }).waitFor()
    const input = called(saved, '/customer-imports').at(-1).body.source
    assert(input.kind === 'document' && input.pageId === saved.source.pageId && input.versionId === saved.source.versionId,
      'A saved document lost its exact version')
    for (const state of ['input_required', 'approval_required', 'denied']) {
      saved.setPreparation(state)
      await addButton(dialog, 7).click()
      await dialog.getByText(imp.states[state], { exact: true }).waitFor()
      assert(executes(saved).length === 0, `${state} property preparation wrote rows`)
    }
    saved.setPreparation(null)
    await addButton(dialog, 7).click()
    await done(dialog, 4).waitFor()

    // A row that is in opens as the record it made, with the values it brought.
    await dialog.getByRole('button', { name: add.done.seeWhich, exact: true }).click()
    await dialog.getByRole('table', { name: imp.resultsRows }).getByRole('link', { name: imp.openRecord }).first().click()
    const { page } = document
    await page.getByRole('heading', { name: 'Imported client', exact: true }).waitFor()
    assert(await field(page, 'Preferred language').inputValue() === 'Czech', 'An imported value is missing from the record')
  } finally { await document.context.close() }

  // Receipts reach every row, past the two hundred one read returns.
  const many = clientImportFixture(createCommsFixtures, { total: 206 })
  const large = await createPage(browser, many, 1440, 900)
  try {
    const dialog = await openAdd(large.page, adminUrl)
    await readFile(dialog)
    await addButton(dialog, 205).click()
    await done(dialog, 202).waitFor({ timeout: 120_000 })
    await dialog.getByRole('button', { name: add.done.seeWhich, exact: true }).click()
    const receipts = dialog.getByRole('table', { name: imp.resultsRows })
    await receipts.getByRole('button', { name: imp.retryRow }).waitFor()
    await dialog.getByRole('combobox', { name: 'Items per page' }).selectOption('100')
    await receipts.getByRole('cell', { name: '101', exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Next page' }).click()
    await receipts.getByRole('cell', { name: '201', exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Next page' }).click()
    await receipts.getByRole('cell', { name: '206', exact: true }).waitFor()
    assert(await dialog.getByRole('button', { name: 'Next page' }).isDisabled(), 'The last receipt page stayed open-ended')
    await shot(large.page, shots, 'receipts-over-200')
  } finally { await large.context.close() }

  // The CRM is unavailable after one page: adding pauses, and carries on only when asked.
  const changing = clientImportFixture(createCommsFixtures)
  changing.stopAfterPage()
  const blocked = await createPage(browser, changing, 1440, 900)
  try {
    let dialog = await openAdd(blocked.page, adminUrl)
    await readFile(dialog)
    await addButton(dialog, 7).click()
    await dialog.getByText(imp.errors.failed, { exact: true }).waitFor()
    await dialog.getByRole('heading', { name: add.adding.pausedTitle, exact: true }).waitFor()
    assert(await dialog.getByRole('button', { name: add.review.columnsChangeLabel }).count() === 0,
      'A partly written import offered its columns for change')
    assert(executes(changing).length === 1 && changing.batch.counts.pending === 2, 'A stopped import kept writing')
    await shot(blocked.page, shots, 'stopped')
    await blocked.page.reload({ waitUntil: 'domcontentloaded' })
    dialog = blocked.page.getByRole('dialog', { name: add.title, exact: true })
    await dialog.getByRole('button', { name: imp.resume, exact: true }).waitFor()
    assert(executes(changing).length === 1, 'Reading a stopped import back resumed its writes')
    changing.allowRemainingPages()
    await dialog.getByRole('button', { name: imp.resume, exact: true }).click()
    await done(dialog, 4).waitFor()
    assert(executes(changing).length === 2 && changing.batch.counts.pending === 0, 'A repaired import did not carry on')
    assert(called(changing, '/confirm').length === 1, 'Carrying on repeated the property preparation')
    changing.expire()
    await blocked.page.reload({ waitUntil: 'domcontentloaded' })
    await dialog.getByText(imp.states.expired, { exact: true }).waitFor()
    await dialog.getByRole('button', { name: add.done.seeWhich, exact: true }).click()
    await dialog.getByRole('table', { name: imp.resultsRows }).waitFor()
    assert(await dialog.getByRole('button', { name: imp.retryRow }).count() === 0, 'An expired import offered a replay')
  } finally { await blocked.context.close() }

  // Losing the right to the source while receipts are open clears them, and a replay
  // already under way does not paint them back.
  const fenced = clientImportFixture(createCommsFixtures, { total: 28 })
  const receiptPage = await createPage(browser, fenced, 1440, 900)
  try {
    const { page } = receiptPage
    const dialog = await openAdd(page, adminUrl)
    await readFile(dialog)
    await addButton(dialog, 27).click()
    await done(dialog, 24).waitFor()
    await dialog.getByRole('button', { name: add.done.seeWhich, exact: true }).click()
    const table = dialog.getByRole('table', { name: imp.resultsRows })
    await table.getByRole('button', { name: imp.retryRow }).waitFor()
    fenced.holdReplay()
    const started = page.waitForRequest((request) => request.url().endsWith('/retry-row'))
    const finished = page.waitForResponse((response) => response.url().endsWith('/retry-row'))
    await table.getByRole('button', { name: imp.retryRow }).click()
    await started
    fenced.revokeSource()
    await dialog.getByRole('button', { name: 'Next page', exact: true }).click()
    await dialog.getByText(imp.errors.sourceAccess, { exact: true }).waitFor()
    fenced.releaseReplay()
    await finished
    await page.waitForTimeout(100)
    assert(await table.count() === 0, 'An admitted replay repainted receipts after a fresh refusal')
    assert(executes(fenced).length === 6, 'A revoked import scheduled another page')
    await shot(page, shots, 'revoked-receipts')
  } finally { fenced.releaseReplay(); await receiptPage.context.close() }
}

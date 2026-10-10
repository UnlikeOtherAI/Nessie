import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { clientImportFixture } from './client-import-fixture.mjs'

const localesRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'i18n', 'locales')
const words = (locale = 'en-GB') => {
  const crm = JSON.parse(readFileSync(join(localesRoot, locale, 'commsCrm.json'), 'utf8'))
  return { ...crm.import, recordFieldsFailed: crm.fields.loadFailed,
    moreActions: JSON.parse(readFileSync(join(localesRoot, locale, 'common.json'), 'utf8')).header.moreActions }
}
const assert = (value, message) => { if (!value) throw new Error(message) }
const interpolate = (text, values) => text.replace(/{{(\w+)}}/g, (_, key) => values[key] ?? '')
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const field = (dialog, label) => dialog.getByLabel(new RegExp(`^${escape(label)}\\s*\\*?$`))
const mapping = (dialog, copy, number, header) => field(dialog,
  interpolate(copy.mapColumn, { number, header: header || interpolate(copy.unnamedColumn, { number }) }))
const executes = (fixture) => fixture.importCalls.filter((call) => call.pathname.endsWith('/execute-next-page'))
const screenshot = (page, shots, name) => page.screenshot({ path: join(shots, `client-import-${name}.png`), fullPage: true })
const importedFile = { name: 'clients.txt', mimeType: 'text/plain',
  buffer: Buffer.from('Name\tEmail\tName\t\tInternal\nRobin\trobin@example.com\tDuplicate\tCzech\tliteral\n') }

const openImport = async (page, adminUrl, copy = words()) => {
  await page.goto(`${adminUrl}/comms/customers`, { waitUntil: 'domcontentloaded' })
  const action = page.getByRole('button', { name: copy.action, exact: true })
  const more = page.getByRole('button', { name: copy.moreActions, exact: true })
  await action.or(more).first().waitFor()
  if (await action.isVisible()) await action.click()
  else {
    await more.click()
    await page.getByRole('menuitem', { name: copy.action, exact: true }).click()
  }
  const dialog = page.getByRole('dialog', { name: copy.title, exact: true })
  await field(dialog, copy.team).waitFor()
  return dialog
}

const upload = async (dialog, fixture, copy = words()) => {
  assert(await field(dialog, copy.team).inputValue() === '', 'Multiple teams silently chose a destination')
  assert(await dialog.getByRole('checkbox').count() === 0, 'Destination consent names an unselected team')
  await field(dialog, copy.team).selectOption(fixture.ids.team)
  const input = field(dialog, copy.file)
  assert((await input.getAttribute('accept')).includes('.txt'), 'Excel Unicode Text cannot be selected')
  await input.setInputFiles(importedFile)
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: copy.continue, exact: true }).click()
  await field(dialog, copy.sheet).waitFor()
}

const preview = async (dialog, copy = words()) => {
  await field(dialog, copy.sheet).selectOption('Archive')
  await field(dialog, copy.sheet).selectOption('Clients')
  await field(dialog, copy.headerRow).fill('1')
  await dialog.getByRole('button', { name: copy.preview, exact: true }).click()
  await dialog.getByRole('table', { name: copy.sample }).waitFor()
}

const review = async (dialog, copy = words()) => {
  await dialog.getByRole('button', { name: copy.review, exact: true }).click()
  await dialog.getByRole('button', { name: copy.validate, exact: true }).waitFor()
}

/** A new refusal clears private reads and fences an already-admitted mutation response. */
export const walkImportRevocations = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const copy = words()
  const revokedFixture = clientImportFixture(createCommsFixtures)
  const revoked = await createPage(browser, revokedFixture, 1440, 900)
  try {
    const dialog = await openImport(revoked.page, adminUrl)
    await upload(dialog, revokedFixture)
    await preview(dialog)
    await dialog.getByText('Private sample 784', { exact: true }).waitFor()
    revokedFixture.revokeSource()
    await dialog.getByRole('button', { name: copy.retrySuggestion, exact: true }).click()
    await dialog.getByText(copy.errors.sourceAccess, { exact: true }).waitFor()
    assert(await dialog.getByText('Private sample 784', { exact: true }).count() === 0,
      'Source revocation retained an authorized sample')
    await dialog.getByRole('button', { name: copy.newImport, exact: true }).click()
    assert(!new URL(revoked.page.url()).searchParams.has('importId'), 'New import retained the revoked reference')
    assert(!revokedFixture.importCalls.some((call) => call.pathname.endsWith('/cancel')),
      'Resetting a revoked source depended on a refused cancellation')
    assert(executes(revokedFixture).length === 0, 'Revocation scheduled client writes')
    await screenshot(revoked.page, shots, 'revoked-source-reset')
  } finally { await revoked.context.close() }

  const receiptFixture = clientImportFixture(createCommsFixtures, { total: 28 })
  const receiptPage = await createPage(browser, receiptFixture, 1440, 900)
  try {
    const { page } = receiptPage
    const dialog = await openImport(page, adminUrl)
    await upload(dialog, receiptFixture)
    await preview(dialog)
    await review(dialog)
    await dialog.getByRole('button', { name: copy.start, exact: true }).click()
    const table = dialog.getByRole('table', { name: copy.resultsRows })
    await table.getByRole('button', { name: copy.retryRow }).waitFor()
    receiptFixture.holdReplay()
    const started = page.waitForRequest((request) => request.url().endsWith('/retry-row'))
    const finished = page.waitForResponse((response) => response.url().endsWith('/retry-row'))
    await table.getByRole('button', { name: copy.retryRow }).click()
    await started
    receiptFixture.revokeSource()
    await dialog.getByRole('button', { name: 'Next page', exact: true }).click()
    await dialog.getByText(copy.errors.sourceAccess, { exact: true }).waitFor()
    receiptFixture.releaseReplay()
    await finished
    await page.waitForTimeout(100)
    assert(await table.count() === 0, 'An admitted replay repainted receipts after a fresh access refusal')
    assert(await dialog.getByText('clients.txt → Support CRM', { exact: true }).count() === 0,
      'Receipt revocation retained private source metadata')
    assert(executes(receiptFixture).length === 6, 'Receipt revocation scheduled another page')
    await screenshot(page, shots, 'revoked-receipts')
  } finally { receiptFixture.releaseReplay(); await receiptPage.context.close() }
}

/** Durable proof of source, mapping, optional validation, serialized writes and recovery. */
export const walkClientImport = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const copy = words()
  const fixture = clientImportFixture(createCommsFixtures, { modelFailure: true, total: 28 })
  const desktop = await createPage(browser, fixture, 1440, 900)
  const errors = []
  desktop.page.on('pageerror', (error) => errors.push(String(error)))
  try {
    const { page } = desktop
    const dialog = await openImport(page, adminUrl)
    assert(await page.getByRole('main').getByRole('button', { name: 'Add contact', exact: true }).count() === 1,
      'Import displaced the manual Add contact doorway')
    await screenshot(page, shots, 'source-desktop')
    await upload(dialog, fixture)
    await preview(dialog)
    await dialog.getByText(copy.modelFailed, { exact: true }).waitFor()
    assert(await mapping(dialog, copy, 1, 'Name').inputValue() === 'ignore', 'A failed model faked a successful suggestion')
    await dialog.getByRole('button', { name: copy.retrySuggestion, exact: true }).click()
    await dialog.getByText(copy.suggested, { exact: true }).waitFor()
    await mapping(dialog, copy, 3, 'Name').selectOption('ignore')
    await mapping(dialog, copy, 4, '').selectOption('new')
    await field(dialog, interpolate(copy.propertyLabel, { number: 4 })).fill('Preferred language')
    await mapping(dialog, copy, 5, 'Internal').selectOption('ignore')
    await dialog.getByText('<script>literal</script>', { exact: true }).waitFor()
    assert(await dialog.locator('script').count() === 0, 'Sample text executed as markup')
    await screenshot(page, shots, 'mapping-desktop')
    await review(dialog)
    const sentMapping = fixture.importCalls.find((call) => call.method === 'PUT').body.mappings
    assert(sentMapping[3].destination.key === 'preferred_language', 'The human label did not become a structural property key')
    assert(sentMapping[2].destination.kind === 'ignore' && sentMapping[4].destination.kind === 'ignore', 'Ignore was lost')
    await dialog.getByRole('button', { name: copy.validate, exact: true }).click()
    const validation = dialog.getByRole('table', { name: copy.validationRows })
    await validation.getByRole('cell', { name: '2', exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Next page', exact: true }).click()
    await validation.getByRole('cell', { name: '29', exact: true }).waitFor()
    await validation.getByText(copy.errors.invalidEmail, { exact: false }).waitFor()
    assert(executes(fixture).length === 0, 'Validation wrote client rows')
    await screenshot(page, shots, 'validation-last-row')
    await dialog.getByRole('button', { name: copy.correctMappings, exact: true }).click()
    await dialog.getByRole('table', { name: copy.sample }).waitFor()
    await field(dialog, interpolate(copy.propertyLabel, { number: 4 })).fill('Preferred language')
    await review(dialog)
    await dialog.getByRole('button', { name: copy.start, exact: true }).click()
    const receipts = dialog.getByRole('table', { name: copy.resultsRows })
    await receipts.getByRole('button', { name: copy.retryRow, exact: true }).waitFor()
    assert(fixture.batch.state === 'blocked' && fixture.batch.counts.pending === 0,
      'Final uncertain accounting did not arrive at Results')
    assert(fixture.maxActive === 1 && executes(fixture).length === 6, 'Authenticated pages were not serialized')
    assert(executes(fixture).every((call) => call.body.mappingHash === 'b'.repeat(64)), 'Execution used the pre-confirm mapping hash')
    await screenshot(page, shots, 'partial-results-desktop')
    const downloadEvent = page.waitForEvent('download')
    await dialog.getByRole('button', { name: copy.downloadIssues, exact: true }).click()
    const download = await downloadEvent
    assert(download.suggestedFilename() === 'client-import-issues.csv', 'Issues CSV download lost its filename')
    assert(fixture.importCalls.find((call) => call.pathname.endsWith('/issues.csv')).authorization,
      'Issues CSV bypassed authenticated API access')
    const replay = receipts.getByRole('button', { name: copy.retryRow, exact: true })
    await replay.click()
    await replay.waitFor({ state: 'detached' })
    await receipts.getByRole('link', { name: copy.openRecord }).first().waitFor()
    assert(fixture.batch.counts.uncertain === 0 && fixture.batch.counts.imported === 25,
      'Deliberate replay did not reconcile counts')
    await receipts.getByRole('link', { name: copy.openRecord }).first().click()
    await page.getByRole('heading', { name: 'Imported client', exact: true }).waitFor()
    await page.getByText('Preferred language', { exact: true }).waitFor()
    assert(await field(page, 'Preferred language').inputValue() === 'Czech', 'Imported value is missing from the shared editor')
    await screenshot(page, shots, 'record-live-properties')
    fixture.refuseFields(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'Imported client', exact: true }).waitFor()
    await page.getByText(copy.recordFieldsFailed, { exact: false }).waitFor()
    assert(await field(page, 'Preferred language').count() === 0, 'Refused live fields retained an old property value')
    fixture.refuseFields(false)
    await page.getByRole('button', { name: copy.retry, exact: true }).click()
    assert(await field(page, 'Preferred language').inputValue() === 'Czech', 'Retry did not restore the live imported value')
    assert(errors.length === 0, `Desktop import browser errors: ${errors.join('\n')}`)
  } finally { await desktop.context.close() }

  // The document version is pinned explicitly. A disclosure refusal never reaches preview or the model.
  const sourceFixture = clientImportFixture(createCommsFixtures)
  const document = await createPage(browser, sourceFixture, 1440, 900)
  try {
    const dialog = await openImport(document.page, adminUrl)
    await field(dialog, copy.team).selectOption(sourceFixture.ids.team)
    await dialog.getByRole('radio', { name: copy.documents, exact: true }).click()
    await field(dialog, copy.document).selectOption(sourceFixture.source.versionId)
    await dialog.getByText(/Unsaved or newer changes are excluded/).waitFor()
    await dialog.getByRole('checkbox').check()
    sourceFixture.refuseDisclosure(true)
    await dialog.getByRole('button', { name: copy.continue, exact: true }).click()
    await dialog.getByText(copy.errors.disclosure, { exact: true }).waitFor()
    assert(!sourceFixture.batch, 'A private-source refusal staged the source')
    sourceFixture.refuseDisclosure(false)
    await dialog.getByRole('button', { name: copy.continue, exact: true }).click()
    await preview(dialog)
    await mapping(dialog, copy, 4, '').selectOption('new')
    await field(dialog, interpolate(copy.propertyLabel, { number: 4 })).fill('Preferred language')
    await review(dialog)
    for (const state of ['input_required', 'approval_required', 'denied']) {
      sourceFixture.setPreparation(state)
      await dialog.getByRole('button', { name: copy.start, exact: true }).click()
      await dialog.getByText(copy.states[state], { exact: true }).waitFor()
      assert(executes(sourceFixture).length === 0, `${state} property preparation wrote client rows`)
    }
    sourceFixture.setPreparation(null)
    await dialog.getByRole('button', { name: copy.start, exact: true }).click()
    await dialog.getByRole('table', { name: copy.resultsRows }).waitFor()
    assert(!sourceFixture.importCalls.some((call) => call.pathname.endsWith('/validate')),
      'Optional validation could not be skipped')
    const input = sourceFixture.importCalls.find((call) => call.pathname === '/api/comms/customer-imports').body
    assert(input.source.pageId === sourceFixture.source.pageId
      && input.source.versionId === sourceFixture.source.versionId,
      'Document import lost its exact saved version')
    await screenshot(document.page, shots, 'document-results')
  } finally { await document.context.close() }

  // Closing and reload do read-only recovery. The human explicitly resumes with fresh authority.
  const recoveryFixture = clientImportFixture(createCommsFixtures, { total: 8 })
  const recovery = await createPage(browser, recoveryFixture, 390, 844)
  try {
    const { page } = recovery
    let dialog = await openImport(page, adminUrl)
    await upload(dialog, recoveryFixture)
    await preview(dialog)
    await screenshot(page, shots, 'mapping-phone')
    await review(dialog)
    const execution = page.waitForRequest((request) => request.url().endsWith('/execute-next-page'))
    await dialog.getByRole('button', { name: copy.start, exact: true }).click()
    await execution
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.waitForTimeout(450)
    assert(executes(recoveryFixture).length === 1, 'Closing scheduled another authenticated page')
    const reference = page.url()
    assert(new URL(reference).searchParams.has('importId'), 'Closing lost the resumable URL reference')
    await page.reload({ waitUntil: 'domcontentloaded' })
    dialog = page.getByRole('dialog', { name: copy.title, exact: true })
    await dialog.getByRole('button', { name: copy.resume, exact: true }).waitFor()
    assert(executes(recoveryFixture).length === 1, 'Reload resumed writes without human confirmation')
    recoveryFixture.refuseCancel(true)
    await dialog.getByRole('button', { name: copy.cancelImport, exact: true }).click()
    await dialog.getByText(copy.errors.permission, { exact: true }).waitFor()
    assert(await dialog.getByRole('table', { name: copy.resultsRows }).count() === 0,
      'A refused cancellation falsely displayed final Results')
    await screenshot(page, shots, 'resume-phone')
    recoveryFixture.refuseCancel(false)
    await dialog.getByRole('button', { name: copy.resume, exact: true }).click()
    await dialog.getByRole('table', { name: copy.resultsRows }).getByRole('button', { name: copy.retryRow }).waitFor()
    await screenshot(page, shots, 'results-phone')
    await dialog.getByRole('button', { name: copy.done, exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    const storage = await page.evaluate(() => `${JSON.stringify(localStorage)} ${JSON.stringify(sessionStorage)}`)
    assert(!storage.includes('Private sample 784') && !storage.includes('robin@example.com'),
      'Private spreadsheet rows were persisted')
    assert(executes(recoveryFixture).length === 2, 'Paused recovery unexpectedly scheduled more pages')
    await page.getByRole('button', { name: 'Back to Clients', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/comms')
    await page.locator('nav.mobile-tabbar').getByRole('button', { name: 'Channels', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/channels')
    await page.getByRole('button', { name: 'Account menu', exact: true }).click()
    await page.getByRole('button', { name: 'Switch to other@example.com', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/channels')
    await page.goto(reference, { waitUntil: 'domcontentloaded' })
    dialog = page.getByRole('dialog', { name: copy.title, exact: true })
    await dialog.getByText(copy.errors.unavailable, { exact: true }).waitFor()
    assert(await dialog.getByText('Private sample 784', { exact: true }).count() === 0,
      'The phone retained an old-account sample')
    assert(executes(recoveryFixture).length === 2, 'The phone account switch scheduled old import work')
    await screenshot(page, shots, 'account-switch-phone')
  } finally { await recovery.context.close() }

  // A fresh desktop context tests the real account coordinator and private query boundary.
  const accountFixture = clientImportFixture(createCommsFixtures)
  const account = await createPage(browser, accountFixture, 1440, 900)
  try {
    const { page } = account
    let dialog = await openImport(page, adminUrl)
    await upload(dialog, accountFixture)
    await preview(dialog)
    const reference = page.url()
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Account menu', exact: true }).click()
    await page.getByRole('button', { name: 'Switch to other@example.com', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/channels')
    await page.goto(reference, { waitUntil: 'domcontentloaded' })
    dialog = page.getByRole('dialog', { name: copy.title, exact: true })
    await dialog.getByText(copy.errors.unavailable, { exact: true }).waitFor()
    assert(await dialog.getByText('Private sample 784', { exact: true }).count() === 0,
      'A previous account sample painted under another identity')
    assert(executes(accountFixture).length === 0, 'An account switch scheduled old import work')
    await screenshot(page, shots, 'account-switch-refusal')
  } finally { await account.context.close() }

  // Receipt paging must reach beyond the API's 200-row bound.
  const largeFixture = clientImportFixture(createCommsFixtures, { total: 205 })
  const large = await createPage(browser, largeFixture, 1440, 900)
  try {
    const dialog = await openImport(large.page, adminUrl)
    await upload(dialog, largeFixture)
    await preview(dialog)
    await review(dialog)
    await dialog.getByRole('button', { name: copy.start, exact: true }).click()
    const receipts = dialog.getByRole('table', { name: copy.resultsRows })
    await receipts.getByRole('button', { name: copy.retryRow }).waitFor()
    await dialog.getByRole('combobox', { name: 'Items per page' }).selectOption('100')
    await receipts.getByRole('cell', { name: '101', exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Next page' }).click()
    await receipts.getByRole('cell', { name: '201', exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Next page' }).click()
    await receipts.getByRole('cell', { name: '206', exact: true }).waitFor()
    assert(await dialog.getByRole('button', { name: 'Next page' }).isDisabled(), 'The final receipt page remained open-ended')
    await screenshot(large.page, shots, 'receipt-page-over-200')
  } finally { await large.context.close() }

  const blockedFixture = clientImportFixture(createCommsFixtures)
  blockedFixture.stopAfterPage()
  const blocked = await createPage(browser, blockedFixture, 1440, 900)
  try {
    const dialog = await openImport(blocked.page, adminUrl)
    await upload(dialog, blockedFixture)
    await preview(dialog)
    await review(dialog)
    await dialog.getByRole('button', { name: copy.start, exact: true }).click()
    await dialog.getByText(copy.errors.authorityChanged, { exact: true }).waitFor()
    assert(await dialog.getByRole('button', { name: copy.resume }).isEnabled(), 'Started blocked work has no explicit resume')
    assert(await dialog.getByRole('button', { name: copy.editMappings }).count() === 0,
      'A partially written batch offered mutable mappings')
    await dialog.getByRole('button', { name: copy.steps.results, exact: true }).click()
    await dialog.getByRole('table', { name: copy.resultsRows }).getByRole('link', { name: copy.openRecord }).waitFor()
    assert(executes(blockedFixture).length === 1 && blockedFixture.batch.counts.pending === 3,
      'A blocked page continued authenticated row writes')
    await screenshot(blocked.page, shots, 'blocked-partial-receipts')
    await blocked.page.reload({ waitUntil: 'domcontentloaded' })
    await dialog.getByRole('button', { name: copy.resume, exact: true }).waitFor()
    assert(executes(blockedFixture).length === 1, 'Read-only blocked recovery resumed writes')
    blockedFixture.allowRemainingPages()
    await dialog.getByRole('button', { name: copy.resume, exact: true }).click()
    await dialog.getByRole('table', { name: copy.resultsRows }).getByRole('button', { name: copy.retryRow }).waitFor()
    assert(executes(blockedFixture).length === 2 && blockedFixture.batch.counts.pending === 0,
      'An explicitly repaired blocked import did not resume')
    assert(blockedFixture.importCalls.filter((call) => call.pathname.endsWith('/confirm')).length === 1,
      'Started blocked recovery repeated property preparation')
    blockedFixture.expire()
    await blocked.page.reload({ waitUntil: 'domcontentloaded' })
    await dialog.getByText(copy.states.expired, { exact: true }).waitFor()
    assert(await dialog.getByRole('button', { name: copy.retryRow }).count() === 0, 'Expiry offered an ineligible replay')
    assert(await dialog.getByText('Private sample 784', { exact: true }).count() === 0, 'Expiry retained a visible sample')
  } finally { await blocked.context.close() }

  await walkImportRevocations({ adminUrl, browser, createCommsFixtures, createPage, shots })

  for (const locale of ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']) {
    for (const width of [390, 1440]) {
      const localized = clientImportFixture(createCommsFixtures)
      const screen = await createPage(browser, localized, width, 900)
      const localizedWords = words(locale)
      try {
        await screen.context.addInitScript((language) => localStorage.setItem('nessie.language', language), locale)
        const dialog = await openImport(screen.page, adminUrl, localizedWords)
        await upload(dialog, localized, localizedWords)
        await preview(dialog, localizedWords)
        const box = await dialog.boundingBox()
        assert(box.x >= 0 && box.x + box.width <= width + 1, `${locale} ${width}px: Dialog escapes the viewport`)
        assert(await dialog.getByRole('button', { name: localizedWords.review, exact: true }).isVisible(),
          `${locale} ${width}px: translated next action is unreachable`)
        await screenshot(screen.page, shots, `${locale}-${width}-mapping`)
      } finally { await screen.context.close() }
    }
  }
  process.stdout.write('Client import flows passed: mappings, all-row validation, skips, receipts, recovery and 7 locales.\n')
}

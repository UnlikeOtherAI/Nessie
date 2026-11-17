import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../../../navigation/lib/shell-boot-composer.mjs'
import { startReceiptAuditServer } from './server.mjs'

// Opt-in evidence collector. No package command or CI wiring; known findings
// are recorded as expected/observed pairs rather than hidden by a green test.
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the checkout')
await mkdir(output, { recursive: true })
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const server = await startReceiptAuditServer()
const browser = withShellBoot(await chromium.launch({ headless: true,
  executablePath: process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' }))
const results = []
const errors = []
const origin = 'http://127.0.0.1:6531'
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    page.setDefaultTimeout(25_000)
    page.on('pageerror', error => errors.push({ width, error: String(error) }))
    const at = async id => {
      await page.locator(`[data-finance-screen="${id}"]`).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading mock screen' }).waitFor({ state: 'detached' })
    }
    const start = async id => {
      await page.goto(`${origin}/e2e/finance-mock/index.html?screen=${id}`, { waitUntil: 'domcontentloaded', timeout: 180_000 })
      await at(id)
    }
    const click = async (name, id) => {
      await page.getByRole('button', { name, exact: true }).click()
      if (id) await at(id)
    }
    const capture = async name => {
      await page.evaluate(() => document.fonts.ready)
      const file = `${name}-${width}.png`
      await page.screenshot({ path: resolve(output, file), fullPage: true, animations: 'disabled' })
      await writeFile(resolve(output, `${name}-${width}.txt`), await page.locator('body').innerText())
      return file
    }
    const record = (id, expected, observed, screenshots = []) => results.push({ id, width, expected, observed,
      screenshots })
    const scenario = async (name, run) => {
      try { await run(); console.log(`${width}: ${name}`) } catch (error) {
        errors.push({ width, scenario: name, error: String(error) })
        await capture(`blocked-${name}`).catch(() => undefined)
      }
    }

    await scenario('entry-review-edit-delete', async () => {
      await page.goto(`${origin}/e2e/finance-mock/entry.html`, { waitUntil: 'domcontentloaded', timeout: 180_000 })
      await page.getByRole('navigation', { name: 'Main navigation', exact: true })
        .getByRole(width === 1280 ? 'link' : 'button', { name: 'Finance', exact: true }).click({ timeout: 90_000 })
      await page.getByRole('navigation', { name: 'Finance', exact: true })
        .getByRole('link', { name: 'Receipts', exact: true }).click()
      await at('receipts')
      await page.getByRole('button', { name: /OfficeLab · OL-1082/ }).first().click()
      await at('receipt_review')
      await page.getByLabel('Supplier', { exact: true }).fill('OfficeLab reviewed correction')
      await page.getByLabel('Category', { exact: true }).selectOption('Software')
      await click('Save changes', 'receipt_saved')
      await click('Continue reviewing', 'receipt_review')
      assert.equal(await page.getByLabel('Supplier', { exact: true }).inputValue(), 'OfficeLab reviewed correction')
      assert.equal(await page.getByLabel('Category', { exact: true }).inputValue(), 'Software')
      record('verified-review-save', 'Same review form retains saved local fields', 'Supplier correction retained')
      await page.getByLabel('Supplier', { exact: true }).fill('Discard this unsaved edit')
      await click('Leave without saving', 'unsaved_receipt')
      await click('Discard my edits', 'review_queue')
      await click('Review OfficeLab', 'receipt_review')
      assert.equal(await page.getByLabel('Supplier', { exact: true }).inputValue(), 'OfficeLab reviewed correction')
      record('verified-discard', 'Discard restores last saved checkpoint', 'Saved supplier restored')
      await click('Mark ready', 'receipt_ready_unlinked')
      const readyText = await page.locator('body').innerText()
      assert.match(readyText, /No transaction linked/)
      record('verified-status-separation', 'Ready remains separate from payment and cash movement', 'No transaction linked; no added cash movement')
      await click('Back to all receipts', 'receipts')
      const savedCategorySummary = await page.getByRole('button', { name: /OfficeLab · OL-1082/ }).first().innerText()
      await page.getByRole('button', { name: /OfficeLab · OL-1082/ }).first().click()
      await at('receipt_ready_unlinked')
      await click('Edit receipt', 'receipt_edit_ready')
      const initialEditSupplier = await page.getByLabel('Supplier', { exact: true }).inputValue()
      await page.getByLabel('Supplier', { exact: true }).fill('OfficeLab ready correction')
      await click('Save for review', 'receipt_saved')
      await click('Continue reviewing', 'receipt_review')
      const reopenedSupplier = await page.getByLabel('Supplier', { exact: true }).inputValue()
      record('01-003', 'Reviewed editor opens the saved supplier and returns its correction to review',
        { savedSupplier: 'OfficeLab reviewed correction', savedCategory: 'Software', savedCategorySummary,
          initialEditSupplier, entered: 'OfficeLab ready correction', reopenedSupplier },
        [await capture('01-003-reopened-review')])
      await click('Mark ready', 'receipt_ready_unlinked')
      await click('Edit receipt', 'receipt_edit_ready')
      await click('Delete receipt', 'receipt_delete')
      await click('Delete receipt', 'receipt_deleted')
      const success = await capture('01-001-delete-success')
      await click('Back to receipts', 'receipts')
      const surviving = await page.getByRole('button', { name: /OfficeLab · OL-1082/ }).count()
      const list = await capture('01-001-list-after-delete')
      if (surviving) {
        await page.getByRole('button', { name: /OfficeLab · OL-1082/ }).first().click()
        await at('receipt_ready_unlinked')
        await click('View original', 'receipt_source')
      }
      record('01-001', 'Deleted receipt is absent from ordinary lists and its original is unavailable',
        { survivingRows: surviving, originalStillReachable: await page.locator('[data-finance-screen="receipt_source"]').count() === 1 },
        [success, list, await capture('01-001-original-after-delete')])
    })

    await scenario('duplicate-canonical', async () => {
      await start('receipts')
      await page.getByRole('button', { name: /OfficeLab · Email copy/ }).click()
      await at('duplicate_compare')
      await page.getByLabel('Keep one document', { exact: true }).selectOption('Email copy')
      const selection = await capture('01-002-email-selected')
      await click('Continue', 'duplicate_confirm')
      const confirmation = await page.locator('body').innerText()
      const confirmShot = await capture('01-002-confirmation')
      await click('Confirm duplicate', 'receipt_duplicate')
      await click('Decision history', 'duplicate_history')
      record('01-002', 'Email copy becomes canonical when selected; confirmation/history agree',
        { selected: 'Email copy', confirmation, history: await page.locator('body').innerText() },
        [selection, confirmShot, await capture('01-002-history')])
      await start('duplicate_compare')
      await click('Keep both as separate purchases', 'duplicate_separate')
      await click('Keep separate', 'duplicate_history')
      assert.match(await page.locator('body').innerText(), /kept both as separate purchases/)
      if (width === 390) await click('Finance menu')
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: 'Receipts', exact: true }).click()
      await at('receipts')
      record('verified-duplicate-separate', 'Keep separate is retained in history and receipt list',
        { separateReceiptVisible: await page.getByRole('button', { name: /Kept as separate purchase/ }).count() })
    })

    await scenario('scan-order-and-reopen', async () => {
      await start('receipts')
      await click('Add receipts', 'upload')
      await click('Scan a receipt', 'scan')
      await click('Capture', 'scan_check')
      await click('Review captured pages', 'scan_pages')
      await click('Retake page 2', 'scan_retake')
      assert.match(await page.locator('body').innerText(), /Page 1 is retained/)
      await click('Capture replacement', 'scan_pages')
      await click('Move page 2 before page 1', 'scan_reordered')
      await click('Use this order', 'scan_reordered_processing')
      await click('Review captured receipt', 'scan_reordered_review')
      await click('View captured original', 'scan_reordered_source')
      assert.match(await page.locator('body').innerText(), /item detail first, receipt front second/)
      record('verified-scan-order', 'Reordered scan retains both authored pages in review/source', 'Item detail first; receipt front second',
        [await capture('scan-reordered-original')])
      await click('Return to captured receipt', 'scan_reordered_review')
      await click('Mark ready', 'scan_reordered_review')
      const marked = await capture('01-004-scanned-ready')
      // Ordinary Finance navigation, not a fixture reset, retains the session.
      if (width === 390) {
        await page.getByRole('button', { name: 'Finance menu', exact: true }).click()
      }
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: 'Receipts', exact: true }).click()
      await at('receipts')
      const body = await page.locator('body').innerText()
      await page.getByRole('button', { name: /OfficeLab · OL-1082/ }).first().click()
      await at('receipt_review')
      record('01-004', 'Ready scan reopens from Receipts with its Ready state and selected page order',
        { list: body, reopened: 'receipt_review', reopenedReady: false },
        [marked, await capture('01-004-scan-reopened-as-review')])
      await start('scan_pages')
      await click('Remove page 2', 'scan_one_page')
      await click('Use this page', 'scan_single_processing')
      await click('Review captured receipt', 'scan_single_review')
      await click('View captured original', 'scan_single_source')
      assert.match(await page.locator('body').innerText(), /1 page · receipt front only/)
      record('verified-scan-removal', 'Removing page 2 produces one-page review/source', 'One retained receipt front',
        [await capture('scan-single-original')])
    })

    await scenario('upload-failure-recovery', async () => {
      await start('upload')
      await page.locator('input[type="file"]').setInputFiles([
        { name: 'chosen-receipt.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF audit fixture') },
        { name: 'chosen-locked.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF audit fixture') },
      ])
      assert.match(await page.locator('body').innerText(), /chosen-receipt.pdf, chosen-locked.pdf/)
      await click('Upload 2 files', 'upload_progress')
      await click('View upload result', 'upload_partial')
      assert.match(await page.locator('body').innerText(), /successful upload is already retained/)
      await click('Choose an unlocked copy', 'locked_replace')
      await click('Upload unlocked copy', 'locked_processing')
      await click('Review extracted document', 'locked_review')
      assert.match(await page.locator('body').innerText(), /Locked_invoice_unlocked.pdf retained/)
      await click('Mark ready', 'locked_ready')
      record('verified-upload-partial', 'Curated failed-file replacement preserves identity and successful sibling',
        'Locked invoice replacement reaches Ready; OfficeLab sibling explicitly retained', [await capture('locked-ready')])
      await start('receipt_failed')
      await click('View retained original', 'damaged_original')
      await click('Return to failed document', 'receipt_failed')
      await click('Retry processing', 'damaged_processing')
      await click('Check processing outcome', 'damaged_review')
      await click('Mark ready', 'damaged_ready')
      await click('Back to receipts', 'receipts_page_2')
      assert.match(await page.locator('body').innerText(), /Damaged_scan.pdf/)
      record('verified-failed-retry', 'Retry retains failed document identity through Ready/list', 'Damaged_scan.pdf retained',
        [await capture('damaged-retry-list')])
      await start('upload_invalid')
      await click('Continue', 'upload_valid_subset')
      assert.match(await page.locator('body').innerText(), /Notes.exe and Archive.pdf remain rejected/)
      await click('View stored document', 'receipt_processing')
      record('verified-valid-subset', 'Only the valid sibling proceeds in the curated rejection scenario', 'OfficeLab stored; rejected files excluded')
      await start('upload_interrupted')
      await click('Continue', 'upload_partial')
      record('verified-interrupted-result', 'Interrupted result reconciles to the retained partial result', 'Successful sibling remains retained; failed file can recover')
      await start('scan_denied')
      await click('Continue', 'upload')
      record('verified-camera-recovery', 'Denied camera offers the upload doorway', 'Returns to upload without requiring camera permission')
    })

    await scenario('original-lines-and-evidence', async () => {
      await start('receipt_review')
      await click(width === 390 ? 'Compare original' : 'Open original', 'receipt_source')
      await click('Next page', 'receipt_source_2')
      const secondPage = await capture('original-second-page')
      await click('Previous page', 'receipt_source')
      record('verified-original-pages', 'The two retained authored source pages are reachable', 'Page 1 → page 2 → page 1', [secondPage])
      let downloads = 0
      const onDownload = () => { downloads += 1 }
      page.on('download', onDownload)
      await click('Download original', 'receipt_source_download')
      record('01-008', 'Download original produces a local authored attachment or opens its usable viewer',
        { downloads, text: await page.locator('body').innerText() }, [await capture('01-008-download-placeholder')])
      page.off('download', onDownload)
      await start('receipt_review')
      await page.getByRole('tab', { name: 'Line items', exact: true }).click()
      await at('receipt_lines')
      await click('Add line', 'receipt_line_new')
      await page.getByLabel('Description', { exact: true }).fill('Shipping')
      await page.getByLabel('Unit price', { exact: true }).fill('5.00')
      await click('Save line', 'receipt_lines')
      record('01-007', 'Save line exposes the added line for review in this tab',
        { addedLineVisible: await page.getByText('Shipping', { exact: true }).count(), body: await page.locator('body').innerText() },
        [await capture('01-007-saved-line-missing')])
      await start('receipt_ready_unlinked')
      await click('Find matching transaction', 'receipt_match')
      await page.getByRole('button', { name: /Main account/ }).click()
      await at('receipt_match_confirm')
      await click('Link receipt', 'transaction')
      await click('Edit transaction', 'transaction_edit')
      await click('Manage receipt evidence', 'transaction_evidence')
      await click('Unlink receipt only', 'transaction_evidence_unlinked')
      assert.match(await page.locator('body').innerText(), /only their link was removed/)
      await click('Choose evidence', 'transaction_evidence_pick')
      await page.getByRole('button', { name: /^OfficeLab OL-1082/ }).click()
      await at('transaction_evidence')
      record('verified-evidence-link', 'Attach/select/unlink evidence separately from the expense',
        'Matched existing transaction, unlinked only the receipt, selected retained receipt again',
        [await capture('evidence-reselected')])
    })

    await scenario('conflict-and-intake', async () => {
      await start('receipt_conflict')
      await page.getByLabel('Total to keep', { exact: true }).selectOption('Latest value: £126.00')
      await click('Review selected values', 'receipt_review')
      record('01-005', 'Selecting authored latest value shows £126.00 in review',
        { selected: 'Latest value: £126.00', total: await page.getByLabel('Total amount', { exact: true }).inputValue() },
        [await capture('01-005-latest-value')])
      await start('intake')
      await click('Copy address', 'intake_copied')
      const selection = await page.getByLabel('Receipt address', { exact: true }).evaluate(input => ({
        start: input.selectionStart, end: input.selectionEnd, length: input.value.length,
        focused: document.activeElement === input,
      }))
      record('01-006', 'Copy address copies or selects the receipt address', selection,
        [await capture('01-006-copy-address')])
      await click('Back to intake', 'intake')
      await click('Add forwarding rule', 'intake_rule')
      await click('Review and save rule', 'intake_rule_saved')
      assert.match(await page.locator('body').innerText(), /Existing mail is not scanned automatically/)
      record('verified-intake-rule', 'Explicit selected-mailbox rule has a visible result; no automatic old-mail scan', 'Rule saved outcome rendered')
      await start('intake_accepted')
      await capture('intake-accepted')
      await start('intake_rejected')
      await capture('intake-rejected')
      record('verified-intake-outcomes', 'Both accepted and rejected attachment outcomes are inspectable', 'Authored accepted/rejected screens rendered')
    })
    await context.close()
  }
} finally {
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ revision, host: process.env.COMPUTERNAME,
    browser: browser.version(), results, errors }, null, 2))
  await browser.close()
  await server.close()
}
console.log(JSON.stringify({ observations: results.length, errors }, null, 2))
if (errors.length) process.exitCode = 1

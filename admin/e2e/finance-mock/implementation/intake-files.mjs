import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { createServer } from 'vite'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_PORT, ADMIN_URL, ADMIN_ROOT, REPO_ROOT } from '../../navigation/lib/config.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const base = process.env.FINANCE_INTAKE_BASE === '1'
const baseRevision = '0f529d0b1309a638e068be002895cf11e5df3c59'
await mkdir(output, { recursive: true })
await mkdir(resolve(output, 'downloads'), { recursive: true })
const server = await createServer({ root: ADMIN_ROOT, configFile: resolve(ADMIN_ROOT, 'vite.config.ts'),
  resolve: { alias: { '@nessie/executor-protocol': resolve(REPO_ROOT, 'executor/packages/protocol/src') } },
  cacheDir: resolve(ADMIN_ROOT, `node_modules/.vite-finance-intake-${base ? 'base' : 'after'}`),
  optimizeDeps: { entries: ['e2e/finance-mock/index.html'] },
  plugins: base ? [{ name: 'immutable-intake-base', enforce: 'pre', load(id) {
    const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
    if (path.startsWith('admin/src/components/features/finance/') && /\.tsx?$/.test(path)) {
      return execFileSync('git', ['show', `${baseRevision}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' })
    }
    if (/^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path)) {
      return execFileSync('git', ['show', `${baseRevision}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' })
    }
  } }] : [],
  server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
})
let browser, currentPage
const results = [], downloads = []
try {
  await server.listen()
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.equal(health.status, 200)
  assert.match(await health.text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    await context.addInitScript(() => {
      const urls = new Set(), create = URL.createObjectURL, revoke = URL.revokeObjectURL
      URL.createObjectURL = value => { const url = create(value); urls.add(url); return url }
      URL.revokeObjectURL = url => { urls.delete(url); return revoke(url) }
      Object.assign(window, { __intakeUrls: urls, __copiedAddresses: [] })
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => {
        window.__copiedAddresses.push(value)
        throw new DOMException('Denied for recovery verification', 'NotAllowedError')
      } }, configurable: true })
    })
    const page = await context.newPage(), errors = [], requests = []
    currentPage = page
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]`)
    const wait = async id => {
      await screen(id).waitFor()
      await screen(id).getByText('Loading page…', { exact: true }).waitFor({ state: 'hidden' })
      await page.evaluate(() => document.fonts.ready)
    }
    const click = name => page.getByRole('button', { name, exact: true }).click()
    const row = async text => {
      if (await screen('receipts').isVisible()) {
        await page.getByLabel('Search receipts', { exact: true }).fill(text)
        await page.getByRole('row').filter({ hasText: text }).getByRole('button').first().click()
      } else if (await screen('transactions').isVisible()) {
        await page.getByLabel('Search transactions', { exact: true }).fill(text)
        await page.getByRole('row').filter({ hasText: text }).getByRole('button').first().click()
      } else await page.getByRole('button').filter({ hasText: text }).first().click()
    }
    const menu = async name => {
      if (width === 390) await click('Finance menu')
      await page.getByRole('navigation', { name: 'Finance', exact: true })
        .getByRole('link', { name, exact: true }).click()
    }
    const capture = async name => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name)
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
      results.push({ name, width, screen: await page.locator('[data-finance-screen]').last().getAttribute('data-finance-screen') })
    }
    const start = async () => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu`, { waitUntil: 'domcontentloaded', timeout: 180000 })
      await page.getByRole('navigation', { name: 'Finance', exact: true })
        .getByRole('link', { name: 'Receipts', exact: true }).click()
      await wait('receipts')
    }
    const select = async files => {
      await page.locator('input[type=file]').setInputFiles(files)
      if (!base) await page.getByText('Checking selected files…', { exact: true }).waitFor({ state: 'hidden' })
    }
    const makeBytes = async label => Buffer.from(await page.evaluate(label => {
      const canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 560
      const ctx = canvas.getContext('2d'); ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 480, 560)
      ctx.fillStyle = '#14243b'; ctx.font = '28px sans-serif'; ctx.fillText(label, 30, 65)
      ctx.font = '20px sans-serif'; ctx.fillText('7 November 2026', 30, 120)
      ctx.fillText('Supplies   £10.00', 30, 210); ctx.fillText('Tax          £2.00', 30, 255)
      ctx.fillText('Total       £12.00', 30, 315); ctx.fillText('INTAKE-BYTES-07', 30, 440)
      return canvas.toDataURL('image/png').split(',')[1]
    }, label), 'base64')
    const bytes = await makeBytes('Retained local original'), replacementBytes = await makeBytes('Replacement original')
    const supportingBytes = await makeBytes('Supporting original')
    const file = { name: 'Local-original.png', mimeType: 'image/png', buffer: bytes }
    const replacement = { ...file, name: 'Replacement-original.png', buffer: replacementBytes }
    const hash = data => createHash('sha256').update(data).digest('hex')
    const download = async (button = 'Download original', expected = bytes) => {
      const event = page.waitForEvent('download')
      await click(button)
      const saved = await event, artifact = `downloads/${width}-${downloads.length + 1}-${saved.suggestedFilename()}`
      await saved.saveAs(resolve(output, artifact))
      const actual = await readFile(resolve(output, artifact))
      assert.equal(hash(actual), hash(expected))
      downloads.push({ width, filename: saved.suggestedFilename(), artifact,
        size: actual.length, sha256: hash(actual) })
    }
    await start()
    await click('Add receipts'); await wait('upload')
    if (!base) { await click('Keep selected files'); await page.getByRole('alert').filter({ hasText: 'Choose a file first.' }).waitFor() }
    await capture('upload-no-file')
    await select([file]); await capture('upload-selected')
    if (base) {
      await click('Upload 2 files'); await wait('upload_progress'); await capture('upload-result')
      await start(); await row('OfficeLab · OL-1082'); await wait('receipt_review')
      await click('Open original'); await wait('receipt_source'); await capture('authored-source')
      await click('Next page'); await wait('receipt_source_2'); await capture('missing-page')
      await start(); await menu('Preferences'); await wait('preferences'); await row('Receipt intake'); await wait('intake')
      await capture('intake-home')
      await click('Copy address'); await wait('intake_copied')
      await click('Back to intake'); await wait('intake'); await click('Add forwarding rule'); await wait('intake_rule')
      await page.getByLabel('Sender', { exact: true }).fill('orders@local.example')
      await page.getByLabel('Subject contains', { exact: true }).fill('November invoice')
      await page.getByLabel('Include PDF and image attachments only', { exact: true }).uncheck()
      await capture('rule-draft'); await click('Review and save rule'); await wait('intake_rule_saved'); await capture('rule-saved')
      await start(); await menu('Transactions'); await wait('transactions')
      await click('New transaction'); await wait('transaction_new')
      await click('Manage receipt evidence'); await wait('new_transaction_evidence')
      await click('Attach another original'); await wait('new_transaction_evidence_attach')
      await select([{ ...file, name: 'Draft-original.png' }]); await click('Attach reviewed receipt')
      await wait('new_transaction_evidence'); await capture('transaction-draft-original')
    } else {
      await click('Keep selected files'); await wait('upload_progress'); await capture('upload-result')
      await click('Continue later'); await wait('upload_interrupted'); await capture('batch-paused')
      await click('Continue with retained files'); await wait('upload_partial')
      await row('Local-original.png'); await wait('receipt_processing'); await capture('processing-source')
      await click('Check later'); await wait('processing_delayed'); await capture('processing-later')
      await click('Check outcome'); await wait('receipt_review')
      await page.getByLabel('Supplier', { exact: true }).fill('Local stationery')
      await page.getByLabel('Net amount', { exact: true }).fill('10.00')
      await page.getByLabel('Tax amount', { exact: true }).fill('2.00')
      await page.getByLabel('Total amount', { exact: true }).fill('12.00')
      await click('Save changes'); await wait('receipt_saved')
      await menu('Receipts'); await wait('receipts'); await row('Local stationery'); await wait('receipt_review')
      assert.equal(await page.getByLabel('Total amount', { exact: true }).inputValue(), '12.00')
      await click('Mark ready'); await wait('receipt_ready_unlinked')
      await click('Local-original.png'); await wait('receipt_source'); await capture('original-source')
      await click('View original'); await page.getByRole('dialog').waitFor(); await capture('actual-byte-viewer')
      await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' })
      await download()
      assert.equal(await page.evaluate(() => window.__intakeUrls.size), 0)
      await click('Replace original'); await wait('upload')
      await select([replacement]); await capture('replacement-selected'); await click('Cancel'); await wait('receipt_source')
      assert.ok((await screen('receipt_source').innerText()).includes('Local-original.png'))
      await click('Replace original'); await wait('upload'); await click('Replace original')
      await page.getByRole('alert').filter({ hasText: 'Choose a file first.' }).waitFor()
      await select([{ name: 'notes.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') }])
      await capture('replacement-invalid'); await click('Replace original')
      await page.getByRole('alert').filter({ hasText: 'Remove or replace rejected files' }).waitFor()
      await select([replacement]); await click('Replace original'); await wait('receipt_processing')
      await click('Check outcome'); await wait('receipt_review')
      await click('Replacement-original.png'); await wait('receipt_source'); await download('Download original', replacementBytes)
      await click('Return to details'); await wait('receipt_review')
      await click('Attach original'); await wait('upload')
      await select([{ ...file, name: 'Second-original.png', buffer: supportingBytes }])
      await click('Attach original'); await wait('receipt_review'); await capture('attached-originals')
      await click('Second-original.png'); await wait('receipt_source'); await download('Download original', supportingBytes)
      await click('Return to details'); await wait('receipt_review')
      await click('Replacement-original.png'); await wait('receipt_source')
      await click('View original'); await page.getByRole('dialog').waitFor()
      assert.ok(await page.evaluate(() => window.__intakeUrls.size > 0))
      await page.evaluate(() => window.__financeFixtureRetireTeam())
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      await page.waitForFunction(() => window.__intakeUrls.size === 0)
      await start(); await click('Add receipts'); await wait('upload')
      await select([file, { name: 'notes.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') }])
      await click('Keep selected files'); await wait('upload_invalid'); await capture('upload-invalid')
      await click('Keep accepted files'); await wait('upload_valid_subset'); await capture('upload-valid-subset')
      await row('Local-original.png'); await wait('receipt_processing'); await click('Check outcome'); await wait('receipt_review')
      await click('Leave without saving'); await wait('receipts')
      await row('OfficeLab · OL-1082'); await wait('receipt_review'); await click('Open original'); await wait('receipt_source')
      await capture('authored-source')
      await click('Next page'); await wait('receipt_source_2'); await capture('missing-page')
      assert.equal(await page.getByRole('button', { name: 'Download original', exact: true }).count(), 0)
      await click('Previous page'); await wait('receipt_source')
      await click('Return to details'); await wait('receipt_review')
      await click('Attach original'); await wait('upload'); await select([file]); await click('Attach original'); await wait('receipt_review')
      await click('Mark ready'); await wait('receipt_ready_linked'); await click('Edit receipt'); await wait('linked_receipt_edit')
      await click('Delete receipt'); await wait('receipt_delete'); await click('Delete receipt'); await wait('receipt_deleted')
      await menu('Receipts'); await wait('receipts')
      assert.equal(await page.getByRole('row').filter({ hasText: 'OfficeLab · OL-1082 · first upload' }).count(), 0)
      await row('Harbour Cafe'); await wait('receipt_ready'); await click('harbour.pdf'); await wait('receipt_source')
      await click('View original'); await page.getByRole('dialog').waitFor(); await page.keyboard.press('Escape')
      await start(); await menu('Preferences'); await wait('preferences'); await row('Receipt intake'); await wait('intake')
      await capture('intake-home')
      const address = await page.getByLabel('Receipt address', { exact: true }).inputValue()
      assert.equal(await page.getByLabel('Receipt address', { exact: true }).getAttribute('readonly'), '')
      await click('Copy address'); await wait('intake_copied')
      assert.equal(await page.getByLabel('Receipt address', { exact: true }).inputValue(), address)
      assert.deepEqual(await page.evaluate(() => window.__copiedAddresses), [address])
      assert.equal(await page.getByLabel('Receipt address', { exact: true }).evaluate(input =>
        input.selectionEnd - input.selectionStart), address.length)
      await click('Back to intake'); await wait('intake')
      await click('OfficeLab attachment activity'); await wait('intake_accepted'); await capture('intake-accepted')
      await click('Back to intake'); await wait('intake')
      await click('Locked attachment activity'); await wait('intake_rejected'); await capture('intake-rejected')
      await click('Replace original'); await wait('locked_replace'); await select([replacement]); await click('Replace original')
      await wait('receipt_processing'); await click('Check outcome'); await wait('locked_manual'); await capture('locked-manual')
      await menu('Preferences'); await wait('preferences'); await row('Receipt intake'); await wait('intake')
      await click('Add forwarding rule'); await wait('intake_rule'); await click('Review and save rule')
      await page.getByText('Enter a valid sender email address.', { exact: true }).waitFor(); await capture('rule-invalid')
      await page.getByLabel('Sender', { exact: true }).fill('orders@local.example')
      await page.getByLabel('Subject contains', { exact: true }).fill('November invoice')
      await page.getByLabel('Include PDF and image attachments only', { exact: true }).uncheck()
      await capture('rule-draft'); await click('Review and save rule'); await wait('intake_rule_saved')
      await page.getByText('Studio billing mailbox · orders@local.example · November invoice', { exact: true }).waitFor()
      await capture('rule-saved'); await click('Back to intake'); await wait('intake'); await row('orders@local.example')
      await wait('intake_rule'); assert.equal(await page.getByLabel('Sender', { exact: true }).inputValue(), 'orders@local.example')
      await page.getByLabel('Sender', { exact: true }).fill('canceled@local.example'); await click('Cancel'); await wait('intake')
      await row('orders@local.example'); await wait('intake_rule')
      assert.equal(await page.getByLabel('Sender', { exact: true }).inputValue(), 'orders@local.example')
      await click('Cancel'); await wait('intake')
      await start(); await click('Add receipt manually'); await wait('receipt_manual')
      await page.getByLabel('Supplier', { exact: true }).fill('Manual file owner')
      await page.getByLabel('Reason for manual entry', { exact: true }).fill('Checked paper')
      await click('Attach original'); await page.getByRole('dialog').waitFor(); await click('Save and leave'); await wait('upload')
      await select([{ ...file, name: 'Manual-original.png' }]); await click('Attach original'); await wait('receipt_manual')
      await click('Save for review'); await wait('receipt_saved')
      await click('Manual-original.png'); await wait('receipt_source'); await download(); await capture('manual-attached')
      await start(); await menu('Transactions'); await wait('transactions')
      await click('New transaction'); await wait('transaction_new')
      await click('Manage receipt evidence'); await wait('new_transaction_evidence')
      await click('Attach another original'); await wait('new_transaction_evidence_attach')
      await click('Attach original'); await page.getByRole('alert').filter({ hasText: 'Choose a file first.' }).waitFor()
      await select([{ ...file, name: 'Draft-original.png' }]); await click('Attach original')
      await wait('new_transaction_evidence'); await capture('transaction-draft-original')
      await row('Draft-original.png'); await wait('evidence_view_new'); await download()
      await click('Return to details'); await wait('new_transaction_evidence')
      await menu('Transactions'); await wait('transactions'); await row('OfficeLab · OL-1082'); await wait('transaction')
      assert.ok((await screen('transaction').innerText()).includes('OfficeLab'))
    }
    await start(); await row('Paper Depot'); await wait('receipt_failed')
    await click('Replace original'); await wait('damaged_replace'); await select([replacement])
    await capture('damaged-replacement')
    if (!base) {
      await click('Cancel'); await wait('receipt_failed'); await click('Replace original'); await wait('damaged_replace')
      await select([replacement]); await click('Replace original'); await wait('receipt_processing')
      await click('Check outcome'); await wait('damaged_manual'); await capture('damaged-manual-source')
    }
    await start(); await row('Riverside Repairs'); await wait('locked_manual')
    await click('Upload unlocked original'); await wait('locked_replace'); await select([replacement])
    await capture('locked-replacement')
    await start(); await menu('Transactions'); await wait('transactions'); await row('OfficeLab · OL-1082')
    await wait('transaction'); await click('Edit transaction'); await wait('transaction_edit')
    await click('Manage receipt evidence'); await wait('transaction_evidence')
    await click('Attach another original'); await wait('transaction_evidence_attach'); await select([file])
    await capture('existing-evidence-attach')
    if (!base) {
      await click('Attach original'); await wait('transaction_evidence'); await capture('existing-evidence-originals')
      await click('Local-original.png'); await wait('receipt_source'); await download()
    }
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=readonly_finance`,
      { waitUntil: 'domcontentloaded', timeout: 120000 })
    await wait('readonly_finance'); await menu('Receipts'); await wait('readonly_receipts')
    await row('OfficeLab'); await wait('permission_readonly'); await click('View original'); await wait('readonly_source')
    await capture('readonly-source'); await click('Next page'); await wait('readonly_source_2')
    await capture('readonly-missing-page')
    if (!base) {
      assert.equal(await page.getByRole('button', { name: 'Download original', exact: true }).count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Replace original', exact: true }).count(), 0)
      await click('Previous page'); await wait('readonly_source'); await click('Return to details'); await wait('permission_readonly')
    }
    await start(); await row('OfficeLab credit note'); await wait('credit_note')
    await click('View original'); await wait('credit_note_source'); await capture('credit-note-missing-original')
    if (!base) {
      assert.equal(await page.getByRole('button', { name: 'Download original credit note', exact: true }).count(), 0)
      await click('Inspect original purchase separately'); await wait('receipt_review')
    }
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=receipt_source_2_download`,
      { waitUntil: 'domcontentloaded', timeout: 120000 })
    await wait('receipt_source_2_download')
    await page.getByRole('link', { name: 'Receipts', exact: true, includeHidden: true }).waitFor({ state: 'attached' })
    await capture('cold-missing-original')
    if (!base) {
      assert.equal(await page.getByRole('button', { name: 'Download original', exact: true }).count(), 0)
      await click('Previous page'); await wait('receipt_source')
    }
    assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    await context.close()
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify({
    revision: base ? baseRevision : execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim(),
    dirty: Boolean(execFileSync('git', ['status', '--porcelain'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()),
    base, adminPort: ADMIN_PORT, widths: [1280, 390], errors: [], apiRequests: [], results, downloads,
  }, null, 2))
  if (!base && process.env.FINANCE_INTAKE_INTEGRATION !== '1') {
    const before = JSON.parse(await readFile(resolve(output, '../before/results.json'), 'utf8'))
    await writeFile(resolve(output, '../pairs.json'), JSON.stringify(results.map(item => ({
      name: item.name, width: item.width, after: `after/${item.name}-${item.width}.png`,
      before: before.results.some(old => old.name === item.name && old.width === item.width)
        ? `before/${item.name}-${item.width}.png` : null,
      ...before.results.some(old => old.name === item.name && old.width === item.width) ? {} : {
        reason: 'No prior equivalent for this reachable selected-file result or recovery state; the base retained filenames only.',
      },
    })), null, 2))
  }
  console.log(JSON.stringify({ captures: results.length, byteDownloads: downloads.length, base }))
} catch (error) {
  if (currentPage) {
    await currentPage.screenshot({ path: resolve(output, 'failure.png') }).catch(() => undefined)
    await writeFile(resolve(output, 'failure.txt'), `${error.stack}\n${await currentPage.locator('body').innerText()}`)
  }
  throw error
} finally {
  await browser?.close()
  await server.close()
}

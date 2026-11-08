import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL, REPO_ROOT } from '../../navigation/lib/config.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { agentBaseRevision, startAgentExportsServer } from './agent-exports-server.mjs'
import { runAgentExportsFlows } from './agent-exports-flows.mjs'

const output = process.env.FINANCE_EVIDENCE_DIR
if (!output || resolve(output).startsWith(REPO_ROOT)) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
const base = process.env.FINANCE_AGENT_BASE === '1'
const revision = execFileSync('git', ['rev-parse', base ? agentBaseRevision : 'HEAD'], { encoding: 'utf8' }).trim()
const tree = execFileSync('git', ['rev-parse', `${revision}^{tree}`], { encoding: 'utf8' }).trim()
const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()
await mkdir(output, { recursive: true })
const receipts = [], downloads = []
let server, browser, active
try {
  server = await startAgentExportsServer(base)
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', acceptDownloads: true })
    const page = await context.newPage(), errors = [], requests = []
    active = page; page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(120000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (/\/api\//.test(request.url())) requests.push(request.url()) })
    const foreground = () => page.locator('[data-finance-screen]:not([inert] *)').filter({ visible: true })
    const screen = id => page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true })
    const wait = async id => {
      await screen(id).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
      await page.evaluate(() => document.fonts.ready)
    }
    const click = async name => {
      if (name !== 'Back') return page.getByRole('button', { name, exact: true }).click()
      const dialog = page.getByRole('dialog')
      if (await dialog.count()) return dialog.last().getByRole('button', { name: 'Close', exact: true }).click()
      return page.getByRole('button', { name: /^Back/ }).first().click()
    }
    const node = async id => page.locator(`[data-finance-node="${id}"]`).click()
    const row = async text => page.getByRole('row').filter({ hasText: text })
      .or(page.getByRole('button', { name: new RegExp(text) })).first().click()
    const menu = async name => {
      const dialog = page.getByRole('dialog')
      for (let depth = 0; depth < 8 && await dialog.count(); depth++) {
        await dialog.last().getByRole('button', { name: 'Close', exact: true }).click()
        await page.evaluate(async () => (await import('/src/navigation/transition-state.ts')).whenStackSettled())
      }
      assert.equal(await dialog.count(), 0, 'close nested tasks before using the underlying menu')
      if (width === 390 && !await page.getByRole('navigation', { name: 'Finance', exact: true }).isVisible()) await click('Finance menu')
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name, exact: true }).click()
    }
    const capture = async (name, note) => {
      await page.mouse.move(0, 0)
      await page.locator('.admin-page-body').evaluateAll(nodes => nodes.forEach(node => { node.scrollTop = 0 }))
      const path = resolve(output, `${name}-${width}.png`)
      await page.screenshot({ path, animations: 'disabled' })
      const state = await foreground().getAttribute('data-finance-screen')
      const text = await screen(state).innerText()
      receipts.push({ name, width, state, text, note, screenshot: path,
        sha256: createHash('sha256').update(await readFile(path)).digest('hex'), errors: [...errors], financeRequests: [...requests] })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, name)
      const scroller = page.locator('.admin-page-body').last()
      if (await scroller.evaluate(node => node.scrollHeight > node.clientHeight + 1)) {
        await scroller.evaluate(node => { node.scrollTop = node.scrollHeight })
        await page.screenshot({ path: resolve(output, `${name}-lower-${width}.png`), animations: 'disabled' })
      }
    }
    const data = async () => page.evaluate(async () => {
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      let value
      updateFinanceMock(current => { value = structuredClone(current); return current })
      return value
    })
    const download = async name => {
      const pending = page.waitForEvent('download')
      await click('Download file')
      const file = await pending
      const path = resolve(output, `${name}-${width}-${file.suggestedFilename()}`)
      await file.saveAs(path)
      const bytes = await readFile(path)
      const receipt = { name, width, path, filename: file.suggestedFilename(), size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex') }
      downloads.push(receipt)
      return { ...receipt, text: bytes.toString('utf8') }
    }
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('navigation', { name: 'Main navigation', exact: true })
      .getByRole(width === 1280 ? 'link' : 'button', { name: 'Finance', exact: true }).click()
    if (width === 390) {
      await page.getByRole('navigation', { name: 'Finance', exact: true }).waitFor()
      await menu('Overview')
    }
    await wait('overview')
    await menu('Reports'); await wait('reports')
    await page.getByLabel('From', { exact: true }).fill('2026-11-01')
    await page.getByLabel('To', { exact: true }).fill('2026-11-04')
    await row('Income and spending'); await wait('report_income')
    await click('Ask agent about this report'); await wait('agent_report_request'); await capture('report-question')
    if (base) {
      await page.getByLabel('Question or requested file', { exact: true }).fill('  Vysvětli €29 a jeho zdroj, pls?\nNesílej nic ven.  ')
      await click('Send message'); await wait('agent_received'); await capture('received-request')
      await menu('Reports'); await click('Ask agent for a report or export'); await wait('agent_export')
      await page.getByLabel('Records', { exact: true }).selectOption('All matching transactions')
      await page.getByLabel('Requested format and columns', { exact: true }).fill('CSV')
      await capture('export-editor'); await click('Create this file'); await wait('agent_export_running')
      await capture('export-running', 'Ordinary base request cannot reach a ready result')
      for (const [id, name] of [['agent_export_done', 'export-ready'], ['agent_file', 'file-preview'],
        ['agent_export_failed', 'export-failed'], ['agent_access', 'agent-access'],
        ['agent_request', 'agent-composer'], ['agent_personal', 'personal-composer'],
        ['agent_xero', 'xero-review'], ['receipt_xero_sent', 'xero-result'],
        ['xero_delivery_failed', 'xero-failed'], ['xero_delivery_uncertain', 'xero-uncertain'],
        ['xero_draft_reconnect', 'xero-reconnect'], ['agent_chart', 'chart-proposal']]) {
        await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`, { waitUntil: 'domcontentloaded' })
        await wait(id); await capture(name, 'Focused exact-base authored state; not an ordinary completed request')
        if (id === 'agent_chart') {
          await click('Change the request'); await wait('agent_request')
          await page.getByLabel('Message', { exact: true }).fill('Explain this saved chart, bez změn.')
          await click('Send message'); await wait('agent_received'); await capture('chart-context')
        }
        if (id === 'agent_personal') {
          await page.getByLabel('Message', { exact: true }).fill('  PA: spiegami esto, pls?  ')
          await click('Send message'); await wait('agent_received'); await click('Continue conversation'); await wait('agent_personal')
          await menu('Preferences'); await row('Agent access'); await wait('agent_access'); await capture('personal-access')
        }
      }
      await menu('Receipts'); await page.getByLabel('Search receipts', { exact: true }).fill('OL-1082')
      await row('first upload'); await wait('receipt_review')
      await page.getByLabel('Category', { exact: true }).selectOption('Travel'); await click('Save changes')
      await wait('receipt_saved'); await menu('Receipts'); await click('Select receipts'); await wait('receipt_bulk')
      await page.getByRole('checkbox', { name: /Harbour Cafe/ }).uncheck()
      await page.getByRole('button', { name: /^Ask agent about these/ }).click(); await wait('agent_review')
      await capture('category-review'); await click('Apply these 2 category changes'); await wait('agent_result')
      await capture('category-result')
      await menu('Invoices'); await page.getByLabel('Search invoices', { exact: true }).fill('INV-015')
      await row('INV-015'); await wait('invoice_draft'); await click('Issue invoice'); await wait('invoice_issue')
      await click('Issue invoice'); await wait('invoice_issued'); await click('Ask agent to send invoice'); await wait('agent_send')
      await page.getByLabel('Message', { exact: true }).fill('  Dobrý den, invoice attached.\n<script>must stay text</script>  ')
      await capture('message-review'); await click('Send this message'); await wait('agent_sent'); await capture('message-result')
      await menu('Invoices'); await page.getByLabel('Search invoices', { exact: true }).fill('INV-013')
      await row('INV-013'); await wait('invoice_overdue'); await click('Ask agent for a reminder'); await wait('agent_reminder')
      await page.getByLabel('Subject', { exact: true }).fill('  Upomínka číslo 013  ')
      await page.getByLabel('Replace message (optional)', { exact: true }).fill('  Bitte prüfen – díky!  ')
      await capture('reminder-review'); await click('Send reminder'); await wait('reminder_sent'); await capture('reminder-result')
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=invoice_credit`, { waitUntil: 'domcontentloaded' })
      await wait('invoice_credit'); await page.getByLabel('Credit amount · GBP', { exact: true }).fill('125.00')
      await page.getByLabel('Reason', { exact: true }).fill('Částečně zrušeno')
      await click('Ask agent to prepare the credit'); await wait('agent_credit'); await capture('credit-proposal')
      await click('Change request'); await wait('agent_request')
      await page.getByLabel('Message', { exact: true }).fill('Review this exact credit without posting it.')
      await click('Send message'); await wait('agent_received'); await capture('credit-context')
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=receipt_review`, { waitUntil: 'domcontentloaded' })
      await wait('receipt_review'); await click('Mark ready'); await wait('receipt_ready_linked')
      await click('Ask agent to prepare a Xero draft bill'); await wait('agent_xero')
      await click('Create draft bill'); await wait('receipt_xero_sent'); await click('View receipt')
      await wait('receipt_ready_linked'); await capture('receipt-xero-local-readback', 'Base local authored delivery; no provider call')
      await menu('Reports'); await page.getByLabel('From', { exact: true }).fill('2026-11-01')
      await page.getByLabel('To', { exact: true }).fill('2026-11-04'); await row('Income and spending')
      await wait('report_income'); await click('Review rates'); await wait('exchange_rates')
      await click('Add or correct a dated rate'); await wait('exchange_rate_edit')
      await page.getByLabel('Rate: 1 EUR in GBP', { exact: true }).fill('0.90')
      await click('Save rate'); await wait('report_income'); await click('Ask agent about this report')
      await wait('agent_report_request')
      await page.getByLabel('Question or requested file', { exact: true }).fill('  Vysvětli €29 a jeho zdroj, pls?\nNesílej nic ven.  ')
      await capture('report-question-converted')
      await page.getByLabel('Question or requested file', { exact: true }).fill('Keep this exact dated EUR conversion.')
      await click('Send message'); await wait('agent_received'); await capture('received-converted-request')
    } else await runAgentExportsFlows({ page, width, screen, wait, click, node, row, menu, capture, data, download })
    assert.deepEqual(errors, []); assert.deepEqual(requests, [])
    await context.close()
  }
  if (!base && (execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== revision
    || execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim())) {
    throw new Error('Source revision changed during the acceptance replay')
  }
  await writeFile(resolve(output, 'receipt.json'), JSON.stringify({ revision, tree, dirty, base, host: process.env.COMPUTERNAME,
    receipts, downloads }, null, 2))
  console.log(JSON.stringify({ revision, tree, base, states: receipts.length, downloads: downloads.length }))
} catch (error) {
  if (active && !active.isClosed()) {
    await active.screenshot({ path: resolve(output, 'failure.png') }).catch(() => undefined)
    await writeFile(resolve(output, 'failure.txt'), `${error.stack}\n${await active.locator('body').innerText()}`)
  }
  throw error
} finally { await browser?.close(); await server?.close() }

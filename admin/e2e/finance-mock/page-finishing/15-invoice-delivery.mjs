import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from '../implementation/business-server.mjs'

const BASE = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const base = process.env.FINANCE_INVOICE_PHASE === 'before'
const output = resolve(process.env.FINANCE_EVIDENCE_DIR
  ?? 'D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/15-invoice-delivery', base ? 'before' : 'after')
await mkdir(output, { recursive: true })
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = base ? BASE : git('rev-parse', 'HEAD')
const tree = git('rev-parse', `${revision}^{tree}`)
const status = git('status', '--porcelain')
const assignments = JSON.parse(await readFile('docs/testing/finance-mock/completeness-20261107/layout/assignments.json'))
const ids = assignments.groups.find(group => group.id === '15').ids
const changed = ['invoice_015_cancel', 'invoice_cancel', 'invoice_credit', 'invoice_credit_review', 'invoice_issue',
  'invoice_delivery_failed', 'invoice_delivery_uncertain', 'invoice_mailbox_reconnect', 'reminder_failed',
  'reminder_uncertain', 'reminder_mailbox_reconnect', 'invoice_pdf_request', 'invoice_issued_pdf_request',
  'invoice_pdf_ready', 'invoice_issued_pdf_ready', 'invoice_settings']
const server = await startBusinessServer({ immutableRevision: base ? BASE : undefined,
  cacheName: `invoice-delivery-${base ? 'before' : 'after'}` })
let browser
const receipts = [], captures = [], errors = [], requests = []
let page
try {
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const createCasePage = async () => {
      if (page && !page.isClosed()) await page.close()
      page = await context.newPage()
      page.setDefaultTimeout(20000)
      page.setDefaultNavigationTimeout(120000)
      page.on('pageerror', error => errors.push(String(error)))
      page.on('request', request => { if (/\/api\/|api\.nessie/.test(request.url())) requests.push(request.url()) })
    }
    const screen = id => page.locator(`[data-finance-screen="${id}"]`).last()
    const foreground = () => page.getByRole('dialog').count().then(count => count ? page.getByRole('dialog')
      : page.locator('[data-finance-screen]').filter({ visible: true }).last())
    const wait = async id => {
      await page.waitForFunction(id => document.querySelector('main[data-pathname]')?.getAttribute('data-pathname')
        === `/finance/${id}`, id)
      await screen(id).waitFor()
      await screen(id).getByText('Loading page…', { exact: true }).waitFor({ state: 'hidden' })
      await page.evaluate(async () => {
        await document.fonts.ready
        await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
      })
    }
    const start = async (id, assistant = false) => {
      await createCasePage()
      const entry = id ? `screen=${id}` : 'entry=menu'
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?${entry}${assistant ? '&assistant=1' : ''}`,
        { waitUntil: 'domcontentloaded' })
      if (!id) return
      await page.locator('[data-finance-screen]').first().waitFor()
      // Fixture setup uses the real reducer, without changing product routes or adding state selectors.
      await page.evaluate(async id => {
        const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
        const { applyFinanceCommand } = await import('/src/components/features/finance/finance-transition.ts')
        updateFinanceMock(session => {
          const command = (screen, nodeId) => { session = applyFinanceCommand(session,
            { screen, nodeId, actions: [] }).session }
          if (['invoice_015_cancel', 'invoice_015_cancelled', 'invoice_015_paid', 'invoice_issued',
            'invoice_issued_preview', 'invoice_issued_pdf_request', 'invoice_issued_pdf_ready'].includes(id)) {
            command('invoice_issue', 'button_969')
          }
          if (id === 'invoice_015_cancelled') command('invoice_015_cancel', 'button_1864')
          if (id === 'invoice_015_paid') command('payment_new_015', 'button_1769')
          return session
        })
      }, id)
      const actual = await page.evaluate(async id => {
        const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
        const { resolveFinanceDestination } = await import('/src/components/features/finance/finance-transition.ts')
        let actual
        updateFinanceMock(session => { actual = resolveFinanceDestination(id, session); return session })
        return actual
      }, id)
      await screen(actual).waitFor()
      await screen(actual).getByText('Loading page…', { exact: true }).waitFor({ state: 'hidden' })
      await page.evaluate(async () => {
        await document.fonts.ready
        await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
      })
      return actual
    }
    const button = name => page.getByRole('button', { name, exact: true })
    const click = async (name, id) => { await button(name).click(); await wait(id) }
    const capture = async name => {
      const surface = await foreground()
      const scroller = await surface.evaluate(element => {
        let node = element.matches('[role="dialog"]') ? element.querySelector('.overflow-y-auto') : element.closest('.admin-page-body')
        node ??= element.querySelector('.admin-page-body')
        if (!node) node = [...element.querySelectorAll('*')].find(child =>
          ['auto', 'scroll'].includes(getComputedStyle(child).overflowY) && child.scrollHeight > child.clientHeight)
        node?.setAttribute('data-invoice-capture-scroll', '')
        return node ? { height: node.clientHeight, total: node.scrollHeight } : { height: 900, total: 900 }
      })
      for (let top = 0, segment = 0; top < scroller.total; top += Math.max(1, scroller.height), segment++) {
        await page.locator('[data-invoice-capture-scroll]').evaluateAll((nodes, top) => {
          for (const node of nodes) node.scrollTop = top
        }, top)
        await page.evaluate(async () => {
          await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity)
            .map(a => a.finished.catch(() => undefined)))
        })
        const filename = `${name}-${width}-${segment}.png`
        await page.screenshot({ path: resolve(output, filename), animations: 'disabled' })
        captures.push({ name, width, segment, filename, scrollTop: top, scroller })
        if (scroller.total <= scroller.height) break
      }
      await page.locator('[data-invoice-capture-scroll]').evaluateAll(nodes => {
        for (const node of nodes) { node.scrollTop = 0; node.removeAttribute('data-invoice-capture-scroll') }
      })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name)
    }
    // Inspect all assigned route compositions; captures are limited to changed states.
    for (const id of ids) {
      const actual = await start(id)
      const surface = await foreground()
      const body = await surface.innerText()
      const duplicateIds = await page.locator('input[id],textarea[id],select[id]').evaluateAll(nodes => {
        const ids = nodes.map(node => node.id)
        return ids.filter((id, index) => ids.indexOf(id) !== index)
      })
      assert.deepEqual(duplicateIds, [], id)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, id)
      receipts.push({ id, actual, width, body, dialogs: await page.getByRole('dialog').count() })
      if (changed.includes(id)) await capture(id)
    }
    await start('invoice_credit')
    await page.getByRole('dialog').getByLabel('Credit amount · GBP', { exact: true }).fill('1200.001')
    await button('Review credit note').click()
    await wait('invoice_credit')
    await capture('invoice_credit-invalid')
    await start('invoice_settings')
    await page.getByLabel('Legal business name', { exact: true }).fill('')
    await page.getByLabel('Number prefix', { exact: true }).fill('')
    await page.getByLabel('Next number', { exact: true }).fill('0')
    await button('Save invoice details').click()
    await wait('invoice_settings')
    await capture('invoice_settings-invalid')
    const { runInvoiceDeliveryFlows } = await import('./15-invoice-delivery-flows.mjs')
    await runInvoiceDeliveryFlows({ get page() { return page }, width, start, wait,
      click, button, capture, receipts, base })
    await context.close()
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [])
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ revision, tree, status,
    checkoutRevision: git('rev-parse', 'HEAD'), host: process.env.COMPUTERNAME, ids, receipts, captures, errors, requests }, null, 2))
  console.log(`PASS ${receipts.length} invoice receipts, ${captures.length} captures at ${revision}`)
} catch (error) {
  await page?.screenshot({ path: resolve(output, 'failure.png') }).catch(() => undefined)
  await writeFile(resolve(output, 'failure.json'), JSON.stringify({ error: String(error), errors, requests, receipts,
    captures, body: await page?.locator('body').innerText().catch(() => '') }, null, 2))
  throw error
} finally { await browser?.close(); await server.close() }

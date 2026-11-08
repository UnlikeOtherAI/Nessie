import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startBusinessServer } from '../implementation/business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../navigation/lib/config.mjs'

const requiredBase = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const phase = process.env.FINANCE_PAYMENT_PHASE ?? 'after'
const base = phase === 'before'
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const outputRoot = process.env.FINANCE_EVIDENCE_DIR
if (!outputRoot) throw new Error('Set an external FINANCE_EVIDENCE_DIR')
const output = resolve(outputRoot, phase)
const assignment = JSON.parse(await readFile(resolve(REPO_ROOT,
  'docs/testing/finance-mock/completeness-20261107/layout/assignments.json'), 'utf8')).groups.find(group => group.id === '16')
const results = [], flows = [], errors = [], requests = []
await mkdir(output, { recursive: true })
const server = await startBusinessServer({ cacheName: `payments-finishing-${phase}`,
  ...base ? { immutableRevision: requiredBase } : {} })
let browser, page, context
const foreground = () => page.locator('[data-finance-screen]:not([inert]):not([inert] *)').filter({ visible: true }).last()
const settle = () => page.evaluate(async () => {
  await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
  await document.fonts.ready
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
})
const wait = async id => {
  await page.waitForFunction(id => document.querySelector('main[data-pathname]')?.getAttribute('data-pathname')
    === `/finance/${id}`, id)
  await page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true }).waitFor()
  await page.waitForFunction(() => ![...document.querySelectorAll('p[role="status"]')]
    .some(node => node.textContent.startsWith('Loading page')))
  await settle()
}
const click = async id => {
  await settle()
  await page.locator(`[data-finance-node="${id}"]:not([inert] *)`).filter({ visible: true }).click()
  await settle()
}
const field = async (label, value) => page.getByLabel(label, { exact: true }).fill(value)
const records = () => page.evaluate(async () => {
  const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
  let result
  updateFinanceMock(current => { result = structuredClone(current.records); return current })
  return result
})
const capture = async (name, width) => {
  const surface = await page.getByRole('dialog').last().isVisible() ? page.getByRole('dialog').last() : foreground()
  const scrolls = await surface.evaluate(element => [element, ...element.querySelectorAll('*')]
    .filter(node => node.scrollHeight > node.clientHeight + 2 && node.clientHeight > 40
      && /auto|scroll/.test(getComputedStyle(node).overflowY)).map(node => {
      node.scrollTop = 0
      return { height: node.clientHeight, total: node.scrollHeight }
    }))
  const images = []
  const lastSegment = Math.max(0, ...scrolls.map(item => Math.ceil(item.total / item.height) - 1))
  for (let segment = 0; segment <= lastSegment; segment++) {
    await surface.evaluate((element, step) => {
      for (const node of [element, ...element.querySelectorAll('*')]) {
        if (node.scrollHeight > node.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(node).overflowY)) {
          node.scrollTop = step * node.clientHeight
        }
      }
    }, segment)
    const filename = `${name}-${width}-${segment}.png`
    await page.screenshot({ path: resolve(output, filename), animations: 'disabled' })
    images.push(filename)
  }
  await writeFile(resolve(output, `${name}-${width}.txt`), await surface.innerText())
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}: page overflow`)
  const duplicateIds = await page.evaluate(() => [...document.querySelectorAll('[id]')].map(node => node.id)
    .filter((id, index, all) => all.indexOf(id) !== index))
  assert.deepEqual(duplicateIds, [], `${name}: duplicate IDs`)
  results.push({ name, width, screen: await foreground().getAttribute('data-finance-screen'), images, scrolls })
}
const start = async (id, language = 'en-GB', assistant = false) => {
  if (page) await page.close()
  page = await context.newPage()
  await page.addInitScript(locale => localStorage.setItem('nessie.language', locale), language)
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('request', request => { if (/\/api\//.test(request.url())) requests.push(request.url()) })
  await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}${assistant ? '&assistant=1' : ''}`,
    { timeout: 120000, waitUntil: 'domcontentloaded' })
  // Some authored result aliases deliberately resolve to their canonical invoice page.
  await foreground().waitFor()
  await page.waitForFunction(() => ![...document.querySelectorAll('p[role="status"]')]
    .some(node => node.textContent.startsWith('Loading page')))
}
const cancel = async () => page.getByRole('dialog').last().getByRole('button', { name: 'Cancel', exact: true }).click()
const credit = async () => {
  await start('invoice')
  await click('button_993'); await wait('invoice_cancel')
  await click('button_1020'); await wait('invoice_credit')
  await click('button_1026'); await wait('invoice_credit_review')
  await click('button_1774'); await wait('invoice')
}
const fullCredit = async width => {
  await start('invoice'); await click('button_990'); await wait('payment_new')
  await click('button_1872'); await wait('payment_create')
  await click('button_1894'); await wait('invoice')
  const paid = await records()
  assert.equal(paid.business.error, undefined)
  assert.equal(Object.values(paid.business.allocations).filter(row => row.recordId === 'inv014'
    && row.kind === 'payment' && row.linked).reduce((sum, row) => sum + row.amount, 0), 120000)
  await click('button_3290'); await wait(base ? 'paid_invoice_credit' : 'invoice_credit')
  await capture('paid-credit-review', width)
  if (base) await click('button_3292')
  else {
    await click('button_1026'); await wait('invoice_credit_review')
    await click('button_1774')
  }
  await wait('invoice')
  await click('business-refund-entry'); await wait('customer_refund')
}
try {
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.equal(health.status, 200)
  assert.match(await health.text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390, locale: 'en-GB' })
    console.log(`Capturing ${phase} payment/refund tasks at ${width}px`)
    const unchangedOrFlowOnly = new Set(['credit_note', 'expense_correction', 'expense_correction_review',
      'expense_correction_done', 'customer_refund_done', 'paid_refund_done', 'payment_overage_done', 'paid_invoice_credited'])
    if (process.env.FINANCE_PAYMENT_INVENTORY !== '0') for (const id of assignment.ids.filter(id => !unchangedOrFlowOnly.has(id))) {
      await start(id); await capture(`page-${id}`, width)
    }
    await start('invoices')
    await page.locator('[data-finance-screen="invoices"]').getByRole('button', { name: /INV-014.*Oak/ }).click()
    await wait('invoice'); await click('button_990'); await wait('payment_new')
    await click('button_1871'); await wait('payment_pick'); await click('section_1881'); await wait('payment_link_confirm')
    await capture('existing-payment-review', width)
    await click('button_1887'); await wait('payment_pick'); await click('section_1881'); await wait('payment_link_confirm')
    await page.keyboard.press('Escape'); await wait('payment_pick')
    await page.keyboard.press('Escape'); await wait('payment_new')
    await page.keyboard.press('Escape'); await wait('invoice')
    await click('button_990'); await click('button_1871'); await click('section_1881'); await wait('payment_link_confirm')
    await click('button_1886'); await wait('invoice')
    flows.push({ width, name: 'Invoices row, existing payment, choose again, Escape, reopen and commit' })

    if (!base) {
      await start('accounts')
      await page.getByRole('button', { name: 'New account', exact: true }).click(); await wait('account_new')
      await page.getByLabel('Name', { exact: true }).fill('Reserve bank')
      await page.getByLabel('Opening balance', { exact: true }).fill('0.00')
      await page.getByLabel('Balance date', { exact: true }).fill('2026-11-01')
      await page.getByRole('button', { name: 'Create account', exact: true }).click(); await wait('account')
      if (width === 390) await page.getByRole('button', { name: 'Finance menu', exact: true }).click()
      await page.getByRole('navigation', { name: 'Finance', exact: true })
        .getByRole('link', { name: 'Invoices', exact: true }).click()
      await page.getByLabel('Search invoices', { exact: true }).fill('INV-013')
      await page.getByRole('button', { name: /INV-013 · Oak/ }).click(); await wait('invoice_overdue')
    } else await start('invoice_overdue')
    await page.getByRole('button', { name: 'Record payment', exact: true }).click()
    await wait('payment_new_013')
    await field('Amount received · GBP', '0'); await click('button_2774'); await wait('payment_new_013')
    await capture('new-payment-invalid', width)
    await field('Amount received · GBP', '123.45'); await field('Date', '2026-11-06')
    await page.getByLabel('Account', { exact: true }).selectOption({ label: base
      ? 'Reserve bank · GBP' : 'Reserve bank · GBP · #2' })
    const chosenAccount = await page.getByLabel('Account', { exact: true }).inputValue()
    await click('button_2774'); await wait('payment_review_013'); await capture('new-payment-review', width)
    if (!base) {
      const text = await foreground().innerText()
      for (const value of ['123.45', '2026-11-06', 'Reserve bank']) assert.ok(text.includes(value), value)
    }
    await click('button_2930'); await wait('payment_new_013')
    assert.equal(await page.getByLabel('Amount received · GBP', { exact: true }).inputValue(), '123.45')
    await click('button_2774'); await click('button_2929'); await wait('invoice_013_paid')
    assert.match(await foreground().innerText(), /176.55/)
    assert.match(await foreground().innerText(), /123.45/)
    if (!base) {
      assert.equal((await records()).movements['new-payment_new_013-1'].accountId, chosenAccount)
      assert.match(await foreground().innerText(), /Reserve bank · GBP · #2/)
      await capture('same-name-payment-posted', width)
    }
    flows.push({ width, name: 'INV-013 rejected zero, edited amount/date/account, review Back and partial-payment commit' })

    await start('invoice'); await click('button_990'); await click('business-overage-entry'); await wait('payment_overage')
    await field('Apply to INV-014 · GBP', '900'); await click('button_3280'); await wait('payment_overage')
    await capture('overage-invalid', width)
    await field('Apply to INV-014 · GBP', '250.25'); await click('button_3280'); await wait('payment_overage_review')
    await capture('overage-partial-review', width); await cancel(); await wait('payment_overage')
    await page.keyboard.press('Escape'); await wait('payment_invalid')
    await page.keyboard.press('Escape'); await wait('payment_new')
    await page.keyboard.press('Escape'); await wait('invoice')
    assert.equal((await records()).business.allocations['allocation-oak014-overage'], undefined)
    await click('button_990'); await click('business-overage-entry'); await wait('payment_overage')
    await field('Apply to INV-014 · GBP', '750.00'); await click('button_3280'); await wait('payment_overage_review')
    await capture('overage-full-review', width); await click('button_3283'); await wait('payment_overage_done')
    await capture('overage-result', width)
    if (!base) {
      const text = await foreground().innerText()
      for (const value of ['800.00', '750.00', '50.00']) assert.ok(text.includes(value), value)
    }
    flows.push({ width, name: 'Overage capacity error, partial review Cancel, full allocation and retained cash result' })

    await start('locked_transaction'); await click('button_898'); await wait('expense_correction')
    await field('Reason', ''); await click('button_3231'); await wait('expense_correction')
    await field('Reason', 'Corrected supplier charge'); await field('Correction date', '2026-11-09')
    await field('Correct expense total · GBP', '110.25'); await click('button_3231'); await wait('expense_correction_review')
    await capture('correction-review', width); await cancel(); await wait('expense_correction')
    await page.keyboard.press('Escape'); await wait('locked_transaction')
    assert.deepEqual((await records()).ledger.corrections, {})
    await click('button_898'); await field('Reason', 'Corrected supplier charge'); await field('Correction date', '2026-11-09')
    await field('Correct expense total · GBP', '110.25'); await click('button_3231'); await click('button_3234')
    await wait('expense_correction_done'); await capture('correction-result', width)
    if (!base) assert.match(await foreground().innerText(), /110.25/)
    await click('button_3236'); await wait('transaction')
    flows.push({ width, name: 'Correction invalid, snapshot review Cancel/reopen, commit and original-entry return' })

    await credit(); await click('business-refund-entry'); await wait('customer_refund')
    await field('Amount returned · GBP', '500'); await click('button_2430'); await wait('customer_refund')
    await capture('refund-invalid', width)
    await field('Amount returned · GBP', '123.45'); await field('Return date', '2026-11-06')
    await page.getByLabel('Account', { exact: true }).selectOption({ label: 'Reserve bank · GBP' })
    await capture('refund-form', width); await click('button_2430'); await wait('customer_refund_done')
    await capture('refund-result', width); await click('button_2432'); await wait('invoice_history')
    assert.equal((await records()).movements['new-customer_refund-1'].amount, '-123.45')
    flows.push({ width, name: 'Partial-paid invoice credit, refund capacity error, edited refund and history' })

    await credit(); await click('business-refund-entry'); await click('button_3309'); await wait('customer_refund_existing')
    await capture('existing-refund-review', width); await click('button_3311'); await wait('customer_refund_done')
    await capture('existing-refund-result', width)
    flows.push({ width, name: 'Existing refund allocation review and canonical result' })

    await fullCredit(width); await capture('full-refund-doorway', width)
    if (!base) {
      await click('payment-refund-options'); await wait('paid_refund_pick'); await capture('full-refund-picker', width)
      await click('section_3301'); await wait('paid_refund_link'); await capture('full-refund-existing-review', width)
      await cancel(); await wait('paid_refund_pick')
      await page.keyboard.press('Escape'); await wait('invoice')
      await click('business-refund-entry'); await click('payment-refund-options')
      await click('button_3302'); await wait('paid_refund_new'); await capture('full-refund-new-review', width)
      await click('button_3306'); await wait('paid_refund_done'); await capture('full-refund-result', width)
      const refunded = await records(), refundId = refunded.business.settlement.id
      assert.equal(refunded.movements[refundId].amount, '-1200.00')
      assert.equal(refunded.business.allocations[refundId].recordId, 'inv014')
      await click('button_3308'); await wait('invoice_history')
      flows.push({ width, name: 'Full paid credit, restored refund doorway, existing review Cancel, new refund and history' })
    }
    for (const language of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'es', 'it']) {
      await start('payment_new_013', language)
      await capture(`locale-${language}`, width)
      if (!base) assert.equal(await page.evaluate(() => document.documentElement.lang), language)
    }
    if (!base) {
      await start('payment_new_013', 'en-GB', true)
      await page.getByRole('dialog').last().getByRole('button', { name: 'Assistant', exact: true }).click()
      await page.getByTestId('help-rail').filter({ visible: true }).waitFor()
      await page.evaluate(() => window.__fixtureHistoryBack()); await wait('payment_new_013')
      await page.waitForFunction(() => window.__financeNativeTools?.has('nessie_site_agent.page_inspect'))
      const inventory = await page.evaluate(() => window.__financeNativeTools.get('nessie_site_agent.page_inspect')
        .execute({ limit: 100 }, { signal: new AbortController().signal }))
      assert.equal(inventory.status, 'observed')
      const amount = inventory.value.controls.find(control => control.name === 'Amount received · GBP')
      assert.ok(amount)
      const filled = await page.evaluate(ref => window.__financeNativeTools.get('nessie_site_agent.page_fill')
        .execute({ fields: [{ ref, value: '29.99' }] }, { signal: new AbortController().signal }), amount.ref)
      assert.equal(filled.status, 'dispatched')
      assert.equal(await page.getByLabel('Amount received · GBP', { exact: true }).inputValue(), '29.99')
      await page.evaluate(() => window.__fixtureHistoryBack()); await wait('invoice_overdue')
      flows.push({ width, name: 'Shared Help, WebMCP inspection/fill and history Back without committing payment' })
    }
    await context.close(); page = undefined
  }
  assert.deepEqual(errors, [], 'runtime errors')
  assert.deepEqual(requests, [], 'Finance API requests')
} catch (error) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: resolve(output, 'failure.png') })
    await writeFile(resolve(output, 'failure.txt'), `${error}\n${await page.locator('body').ariaSnapshot()}`)
  }
  throw error
} finally {
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ requiredBase, phase, revision: base ? requiredBase : git('rev-parse', 'HEAD'),
    tree: git('write-tree'), dirty: git('status', '--short'), results, flows, errors, requests }, null, 2))
  await browser?.close(); await server.close()
}

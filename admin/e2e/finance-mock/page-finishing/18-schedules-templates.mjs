import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { startBusinessServer } from '../implementation/business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'

const baseRevision = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const base = process.env.FINANCE_18_BASE === '1'
const output = resolve(process.env.FINANCE_EVIDENCE_DIR, base ? 'before' : 'after')
await mkdir(output, { recursive: true })
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = git('rev-parse', 'HEAD'), status = git('status', '--porcelain')
const sourcePaths = base ? git('ls-tree', '-r', '--name-only', baseRevision, 'admin/src/components/features/finance',
  'admin/src/i18n/locales') : git('ls-files', 'admin/src/components/features/finance', 'admin/src/i18n/locales')
const sourceHashes = Object.fromEntries(sourcePaths.split('\n').filter(path => /\.(tsx?|json)$/.test(path)).map(path => [path,
  createHash('sha256').update(base ? execFileSync('git', ['show', `${baseRevision}:${path}`], { maxBuffer: 16 * 1024 * 1024 })
    : readFileSync(path)).digest('hex')]))
const server = await startBusinessServer({ cacheName: `finishing-18-${base ? 'base' : 'final'}`,
  immutableRevision: base ? baseRevision : undefined })
const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
assert.ok(health.ok && (await health.text()).includes('@vite/client'))
const browser = await launchBrowser(), receipts = [], errors = [], requests = []
let page
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', hasTouch: width === 390 })
    page = await context.newPage()
    page.on('dialog', dialog => { void (dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss()) })
    page.setDefaultTimeout(20000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const wait = async id => {
      await page.locator(`[data-finance-screen="${id}"]`).last().waitFor()
      await page.getByText('Loading page…', { exact: true }).waitFor({ state: 'hidden' })
      await page.evaluate(async () => {
        await document.fonts.ready
        await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
      })
    }
    const start = async id => {
      const entry = id === 'software_schedule_fixed' || id === 'software_missed_saved' ? 'schedule_failed'
        : id === 'schedule_custom_saved' ? 'schedule_custom' : id === 'schedule_yearly_saved' ? 'schedule_yearly' : id
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${entry}`,
        { waitUntil: 'domcontentloaded', timeout: 180000 })
      await wait(entry)
      if (id === 'software_schedule_fixed') {
        await page.getByRole('button', { name: 'Choose an active account', exact: true }).click()
        await wait('software_schedule_edit')
        if (!base) await page.getByLabel('Account', { exact: true }).selectOption('eur')
        await page.getByRole('button', { name: 'Save schedule', exact: true }).click(); await wait(id)
      } else if (id === 'software_missed_saved') {
        await page.getByRole('button', { name: 'Review missed entry', exact: true }).click()
        await wait('software_missed_entry')
        if (!base) await page.getByLabel('Account', { exact: true }).selectOption('eur')
        await page.getByRole('button', { name: 'Save transaction', exact: true }).click(); await wait(id)
      } else if (id !== entry) {
        await page.getByRole('button', { name: 'Save schedule', exact: true }).click(); await wait(id)
      }
    }
    const capture = async name => {
      await page.evaluate(async () => {
        await document.fonts.ready
        await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity)
          .map(a => a.finished.catch(() => undefined)))
      })
      const segments = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]')
        const scope = dialog ?? [...document.querySelectorAll('[data-finance-screen]')].find(n => !n.closest('[inert]'))
        return [...scope.querySelectorAll('*')].filter(n => n.scrollHeight > n.clientHeight + 4
          && n.clientHeight > 100 && ['auto', 'scroll'].includes(getComputedStyle(n).overflowY))
          .map(n => ({ tag: n.tagName, className: n.className, height: n.clientHeight, total: n.scrollHeight }))
      })
      const count = Math.max(1, ...segments.map(s => Math.ceil(s.total / s.height)))
      const files = []
      for (let segment = 0; segment < count; segment++) {
        await page.evaluate(segment => {
          const scope = document.querySelector('[role="dialog"]')
            ?? [...document.querySelectorAll('[data-finance-screen]')].find(n => !n.closest('[inert]'))
          for (const n of scope.querySelectorAll('*')) if (n.scrollHeight > n.clientHeight + 4 && n.clientHeight > 100
            && ['auto', 'scroll'].includes(getComputedStyle(n).overflowY)) n.scrollTop = segment * n.clientHeight
        }, segment)
        const file = `${name}-${width}-${segment}.png`
        await page.screenshot({ path: resolve(output, file), animations: 'disabled' }); files.push(file)
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name)
      receipts.push({ name, width, files, segments, text: await page.locator('body').innerText() })
      console.log(`Captured ${name} ${width}: ${count} segment(s)`)
    }
    // All assigned pages are inspected, but only changed presentation states receive pairs.
    const assignments = JSON.parse(await readFile('docs/testing/finance-mock/completeness-20261107/layout/assignments.json'))
    for (const id of assignments.groups.find(group => group.id === '18').ids) {
      await start(id)
      receipts.push({ name: `inspection:${id}`, width, text: await page.locator('body').innerText(),
        controls: await page.locator('button:visible,input:visible,select:visible').evaluateAll(nodes => nodes.map(n =>
          ({ tag: n.tagName, text: n.textContent, id: n.id, invalid: n.getAttribute('aria-invalid') }))) })
      if (['schedule', 'schedule_invalid', 'schedule_custom_saved', 'schedule_weekly_saved', 'schedule_yearly_saved',
        'software_schedule_fixed', 'templates', 'schedules_page_2'].includes(id)) await capture(id)
    }
    await start('template_transfer')
    const template = page.getByRole('dialog')
    await template.getByLabel('Name', { exact: true }).fill('')
    await template.getByRole('button', { name: 'Save template', exact: true }).click()
    await wait('template_transfer'); await capture('template-transfer-invalid')
    if (!base) assert.equal(await template.getByLabel('Name', { exact: true }).getAttribute('aria-invalid'), 'true')
    await template.getByRole('button', { name: 'Close', exact: true }).click(); await wait('templates')
    await start('template_edit')
    await page.getByLabel('Template name', { exact: true }).fill('')
    await page.getByRole('button', { name: 'Save template', exact: true }).click()
    await wait('template_edit'); await capture('template-expense-invalid')
    await start('template_income')
    await page.getByLabel('Name', { exact: true }).fill('')
    await page.getByRole('button', { name: 'Save template', exact: true }).click()
    await wait('template_income'); await capture('template-income-invalid')
    await start('software_missed_entry')
    await page.getByLabel('Amount · EUR', { exact: true }).fill('')
    await page.getByLabel('Payee or payer', { exact: true }).fill('')
    await page.getByLabel('Date', { exact: true }).fill('')
    await page.getByRole('button', { name: 'Save transaction', exact: true }).click()
    await wait('software_missed_entry'); await capture('missed-entry-invalid')
    if (!base) {
      assert.equal(await page.getByLabel('Amount · EUR', { exact: true }).getAttribute('aria-invalid'), 'true')
      assert.equal(await page.getByLabel('Payee or payer', { exact: true }).getAttribute('aria-invalid'), 'true')
      await page.getByLabel('Account', { exact: true }).selectOption('eur')
      await page.getByLabel('Amount · EUR', { exact: true }).fill('29.00')
      await page.getByLabel('Payee or payer', { exact: true }).fill('Reviewed software')
      await page.getByLabel('Date', { exact: true }).fill('2026-11-01')
      await page.getByRole('button', { name: 'Save transaction', exact: true }).click()
      await wait('software_missed_saved')
      await page.getByRole('button', { name: 'View transaction', exact: true }).click(); await wait('transaction')
      await page.getByText('Reviewed software', { exact: true }).first().waitFor()
    }
    await start('software_missed_entry')
    if (!base) await page.getByLabel('Account', { exact: true }).selectOption('eur')
    await page.getByLabel('Type', { exact: true }).selectOption('Transfer')
    await capture('missed-transfer')
    await page.getByLabel('To', { exact: true }).selectOption('Euro account · EUR')
    await page.getByRole('button', { name: 'Save transaction', exact: true }).click()
    await wait('software_missed_entry'); await capture('missed-transfer-invalid')
    if (!base) {
      assert.equal(await page.getByLabel('To', { exact: true }).getAttribute('aria-invalid'), 'true')
      assert.equal(await page.getByLabel('Amount received', { exact: true }).getAttribute('aria-invalid'), 'true')
      await page.getByLabel('To', { exact: true }).selectOption('Main account · GBP')
      await page.getByLabel('Amount received', { exact: true }).fill('25.00')
      await page.getByRole('button', { name: 'Save transaction', exact: true }).click(); await wait('software_missed_saved')
      await page.getByRole('button', { name: 'View transaction', exact: true }).click(); await wait('transfer')
    }
    if (base) {
      await start('template_edit')
      await page.getByLabel('Template name', { exact: true }).fill('Reviewed supplies')
      await page.getByLabel('Default amount · GBP', { exact: true }).fill('-1')
      await page.getByRole('button', { name: 'Save template', exact: true }).click()
      await wait('template_edit'); await capture('template-amount-invalid')
      await start('template_transfer')
      await page.getByRole('dialog').getByLabel('To', { exact: true }).selectOption('Main account · GBP')
      await page.getByRole('dialog').getByRole('button', { name: 'Save template', exact: true }).click()
      await wait('template_transfer'); await capture('template-accounts-invalid')
      await start('schedule_invalid')
      await page.getByLabel('Every number of days', { exact: true }).fill('7')
      await capture('schedule-end-invalid')
    }
    for (const kind of ['custom', 'weekly', 'yearly']) {
      await start(`schedule_${kind}`)
      if (kind === 'custom') await page.getByLabel('Every', { exact: true }).fill('7')
      if (kind === 'weekly') {
        await page.getByLabel('Every number of weeks', { exact: true }).fill('2')
        await page.getByLabel('Wednesday', { exact: true }).uncheck()
      }
      if (kind === 'yearly') {
        await page.getByLabel('Month', { exact: true }).fill('6')
        await page.getByLabel('Day', { exact: true }).fill('15')
      }
      await page.getByLabel('Ends', { exact: true }).selectOption('After a number of entries')
      await page.getByLabel('Number of entries when limited', { exact: true }).fill(kind === 'yearly' ? '1' : '2')
      await page.getByLabel('Ends', { exact: true }).selectOption('On a date')
      assert.equal(await page.getByLabel('Number of entries when limited', { exact: true }).count(), 0)
      await page.getByLabel('End date when limited', { exact: true }).fill('2027-01-01')
      await page.getByLabel('Ends', { exact: true }).selectOption('Never')
      assert.equal(await page.getByLabel('End date when limited', { exact: true }).count(), 0)
      await page.getByLabel('Ends', { exact: true }).selectOption('After a number of entries')
      assert.equal(await page.getByLabel('Number of entries when limited', { exact: true }).inputValue(), kind === 'yearly' ? '1' : '2')
      await page.getByRole('button', { name: 'Save schedule', exact: true }).click(); await wait(`schedule_${kind}_saved`)
      await capture(`schedule-${kind}-limited`)
      if (!base) {
        await page.getByText(`Entry limit · ${kind === 'yearly' ? '1' : '2'}`, { exact: true }).waitFor()
        if (kind === 'weekly') await page.getByText('Monday', { exact: true }).waitFor()
      }
    }
    if (!base) {
      const click = async (name, id) => {
        await page.getByRole('button', { name, exact: true }).click(); await wait(id)
      }
      await start('templates')
      await page.getByRole('button', { name: /Studio supplies/ }).click(); await wait('template_edit')
      await page.getByLabel('Template name', { exact: true }).fill('Cancelled template name')
      await page.getByRole('button', { name: /^Back/ }).first().click(); await wait('templates')
      assert.equal(await page.getByText('Cancelled template name', { exact: true }).count(), 0)
      await page.getByRole('button', { name: /Studio supplies/ }).click(); await wait('template_edit')
      assert.equal(await page.getByLabel('Template name', { exact: true }).inputValue(), 'Studio supplies')
      await page.getByLabel('Template name', { exact: true }).fill('Reviewed supplies')
      await page.getByLabel('Default amount · GBP', { exact: true }).fill('-1')
      await click('Save template', 'template_edit')
      assert.equal(await page.getByLabel('Default amount · GBP', { exact: true }).getAttribute('aria-invalid'), 'true')
      await capture('template-amount-invalid')
      await page.getByLabel('Default amount · GBP', { exact: true }).fill('31.25')
      await click('Save template', 'templates')
      await page.getByRole('button', { name: /Reviewed supplies/ }).click(); await wait('template_edit')
      assert.equal(await page.getByLabel('Default amount · GBP', { exact: true }).inputValue(), '31.25')
      await click('Use now', 'transaction_new')
      assert.equal(await page.getByLabel('Amount · GBP', { exact: true }).inputValue(), '31.25')
      await start('template_transfer')
      const transfer = page.getByRole('dialog')
      await transfer.getByLabel('To', { exact: true }).selectOption('Main account · GBP')
      await click('Save template', 'template_transfer')
      assert.equal(await transfer.getByLabel('To', { exact: true }).getAttribute('aria-invalid'), 'true')
      await capture('template-accounts-invalid')
      await transfer.getByLabel('To', { exact: true }).selectOption('Euro account · EUR')
      await click('Save template', 'templates')
      await page.getByRole('button', { name: /Top up Euro account/ }).click(); await wait('template_transfer')
      assert.equal(await transfer.getByLabel('To', { exact: true }).inputValue(), 'Euro account · EUR')
      await transfer.getByLabel('Name', { exact: true }).fill('Dismissed transfer')
      await page.keyboard.press('Escape'); await wait('templates')
      await page.getByRole('button', { name: /Top up Euro account/ }).click(); await wait('template_transfer')
      assert.equal(await transfer.getByLabel('Name', { exact: true }).inputValue(), 'Top up Euro account')
      await page.evaluate(() => window.__fixtureHistoryBack()); await wait('templates')
      await start('schedule_invalid')
      await click('Save schedule', 'schedule_invalid')
      assert.equal(await page.getByLabel('Every', { exact: true }).getAttribute('aria-invalid'), 'true')
      await page.getByLabel('Every', { exact: true }).fill('7')
      await click('Save schedule', 'schedule_invalid')
      assert.equal(await page.getByLabel('End date when limited', { exact: true }).getAttribute('aria-invalid'), 'true')
      await capture('schedule-end-invalid')
      await page.getByLabel('End date when limited', { exact: true }).fill('2027-01-01')
      await click('Save schedule', 'schedule_custom_saved')
      await page.getByText('Interval in days · 7', { exact: true }).waitFor()
      await click('Edit schedule', 'schedule_custom')
      assert.equal(await page.getByLabel('Every', { exact: true }).inputValue(), '7')
      await page.getByRole('button', { name: /^Back/ }).first().click(); await wait('schedule_new')
      await page.getByRole('button', { name: /^Back/ }).first().click(); await wait('schedules')
      await start('schedule')
      await click('View generated entries', 'transactions')
      await page.getByRole('row').filter({ hasText: 'Studio rent' }).waitFor()
      await click('Back to schedule', 'schedule')
      // Existing shared Help/WebMCP; observations and callbacks remain owned by the shell SDK.
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=template_transfer&assistant=1`,
        { waitUntil: 'domcontentloaded' }); await wait('template_transfer')
      await page.getByRole('button', { name: 'Assistant', exact: true }).click()
      await page.getByTestId('help-rail').filter({ visible: true }).waitFor()
      assert.match(await page.getByTestId('help-rail').filter({ visible: true }).innerText(), /template/i)
      await page.evaluate(() => window.__fixtureHistoryBack())
      const inventory = await page.evaluate(async () => window.__financeNativeTools.get('nessie_site_agent.page_inspect')
        .execute({ limit: 100 }, { signal: new AbortController().signal }))
      assert.equal(inventory.status, 'observed')
      const field = inventory.value.controls.find(control => control.name === 'Name')
      assert.ok(field)
      const fill = await page.evaluate(async ref => window.__financeNativeTools.get('nessie_site_agent.page_fill')
        .execute({ fields: [{ ref, value: 'Shared SDK transfer' }] }, { signal: new AbortController().signal }), field.ref)
      assert.equal(fill.status, 'dispatched')
      assert.equal(await page.getByRole('dialog').getByLabel('Name', { exact: true }).inputValue(), 'Shared SDK transfer')
      receipts.push({ name: 'ordinary-flows-cancel-back-reopen-use-generated-help-webmcp', width, inventory })
    }
    await context.close()
  }
  assert.deepEqual(errors, []); assert.deepEqual(requests, [])
} catch (error) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: resolve(output, 'failure.png') }).catch(() => undefined)
    await writeFile(resolve(output, 'failure.txt'), await page.locator('body').innerText()).catch(() => undefined)
  }
  throw error
} finally {
  await writeFile(resolve(output, 'results.json'), JSON.stringify({ baseRevision, revision: base ? baseRevision : revision,
    tree: git('rev-parse', `${base ? baseRevision : revision}^{tree}`), checkoutRevision: revision, status,
    sourceMode: base ? 'complete immutable Finance sources and finance locale JSON through Git-object Vite loader'
      : 'assigned checkout sources', sourceHashes, host: process.env.COMPUTERNAME, errors, requests, receipts }, null, 2))
  await browser.close(); await server.close()
}

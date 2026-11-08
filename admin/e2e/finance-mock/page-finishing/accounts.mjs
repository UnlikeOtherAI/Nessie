import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { startBusinessServer } from '../implementation/business-server.mjs'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'

const base = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const mode = process.env.FINANCE_ACCOUNTS_MODE ?? 'after'
const output = resolve(process.env.FINANCE_EVIDENCE_DIR
  ?? 'D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/08-accounts', mode)
const git = args => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = git(['rev-parse', 'HEAD'])
const tree = git(['rev-parse', 'HEAD^{tree}'])
const status = git(['status', '--porcelain'])
assert.equal(git(['merge-base', revision, base]), base)
const groups = JSON.parse(await readFile('docs/testing/finance-mock/completeness-20261107/layout/assignments.json', 'utf8'))
const ids = groups.groups.find(group => group.id === '08').ids
await mkdir(output, { recursive: true })
const changedProduct = git(['diff', '--name-only', base, '--', 'admin/src']).split('\n').filter(Boolean)
if (mode === 'before') assert.ok(changedProduct.every(path =>
  /^admin\/src\/components\/features\/finance\/.*\.tsx?$/.test(path)
  || /^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path)
  || ['admin/src/pages/FinancePage.tsx', 'admin/src/navigation/finance-surfaces.ts'].includes(path)),
'Every changed product input must be covered by the immutable base loader')
const server = await startBusinessServer({ cacheName: 'accounts-finishing',
  ...mode === 'before' ? { immutableRevision: base } : {} })
const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
assert.ok(health.ok && (await health.text()).includes('@vite/client'))
console.log(`Accounts ${mode}: HTTP and @vite/client verified at ${ADMIN_URL}`)
const captures = [], inspected = [], flows = [], errors = [], requests = []
let passed = false
let browser
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    page.setDefaultNavigationTimeout(120000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (/\/api\//.test(request.url())) requests.push(request.url()) })
    const surface = () => page.locator('[data-finance-task]').last()
    const screen = id => page.locator(`[data-finance-screen="${id}"]`).filter({ visible: true }).last()
    const button = name => page.getByRole('button', { name, exact: true })
    const wait = async id => {
      await page.waitForFunction(id => document.querySelector('main[data-pathname]')?.getAttribute('data-pathname')
        === `/finance/${id}`, id)
      await screen(id).waitFor()
      await screen(id).getByText('Loading page…', { exact: true }).waitFor({ state: 'hidden' })
      await page.locator('a[href="/finance/accounts"]').first().waitFor({ state: 'attached' })
      await page.evaluate(() => document.fonts.ready)
      await page.evaluate(async () => (await import('/src/navigation/transition-state.ts')).whenStackSettled())
    }
    const start = async id => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`, { waitUntil: 'domcontentloaded' })
      await wait(id)
    }
    const click = async (name, id) => { await button(name).click(); await wait(id) }
    const capture = async (id, state = id) => {
      await page.evaluate(async () => Promise.all(document.getAnimations()
        .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
        .map(animation => animation.finished.catch(() => undefined))))
      const segments = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]')
        const scroller = dialog?.querySelector('.overflow-y-auto')
          ?? [...document.querySelectorAll('[data-finance-screen] .admin-page-body')].find(el => !el.closest('[inert]'))
        if (!scroller) return 1
        scroller.setAttribute('data-accounts-scroller', 'true')
        scroller.scrollTop = 0
        return Math.max(1, Math.ceil(scroller.scrollHeight / Math.max(1, scroller.clientHeight)))
      })
      for (let segment = 0; segment < segments; segment++) {
        await page.locator('[data-accounts-scroller]').evaluateAll((els, segment) => {
          for (const el of els) el.scrollTop = segment * el.clientHeight
        }, segment)
        const filename = `${state}-${width}-${segment}.png`
        await page.screenshot({ path: resolve(output, filename), animations: 'disabled' })
        captures.push({ id, state, width, segment, filename, text: await screen(id).innerText() })
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, state)
      console.log(`Captured ${state} at ${width} (${segments} segments)`)
    }
    const archive = async () => {
      await start('account')
      await click('Edit account', 'account_edit')
      await click('Archive account', 'account_archive')
      await click('Choose replacement for Studio rent', 'account_archive_replace')
      await click('Review archive', 'account_archive_confirm')
      await click('Archive account', 'account_archived_done')
    }
    for (const id of ids) {
      if (id === 'account_archived_done' || id === 'main_account_restore') {
        await archive()
        if (id === 'main_account_restore') await click('Restore Main account', id)
      } else if (id === 'card_payment_recorded') {
        await start('account_card')
        await click('Record card payment as transfer', 'card_payment')
        await click(mode === 'before' ? 'Review £100.00 payment' : 'Review card payment', 'card_payment_review')
        await click('Record card payment', id)
      } else if (id === 'old_cash_account') {
        await start('accounts_archived')
        await page.getByRole('button', { name: /Old cash box/ }).click()
        if (mode === 'before') {
          await wait(id)
          await capture(id, 'old-cash-archive-entry')
        } else {
          await wait('account_restore')
          await capture('account_restore', 'old-cash-archive-entry')
          await click('Keep archived', 'accounts_archived')
          await page.getByRole('button', { name: /Old cash box/ }).click()
          await wait('account_restore')
          await click('Restore account', 'accounts')
          await page.getByRole('button', { name: /Old cash box/ }).click()
          await wait(id)
          flows.push({ width, flow: 'archived-old-cash-doorway-cancel-reopen-restore', passed: true })
        }
      } else if (id === 'child_account') {
        await start('business_accounts')
        await click('Add child account', 'child_account_new')
        await click('Create child account', id)
      } else await start(id)
      const composition = await screen(id).evaluate(el => ({ text: el.innerText,
        tables: el.querySelectorAll('table').length, facts: el.querySelectorAll('dl').length,
        fields: [...el.querySelectorAll('input, select, textarea')].map(node => ({ id: node.id,
          label: node.labels?.[0]?.textContent, value: node.value })),
        buttons: [...el.querySelectorAll('button')].map(node => ({ text: node.textContent,
          className: node.className, disabled: node.disabled })),
        overflow: [...el.querySelectorAll('*')].filter(node => getComputedStyle(node).overflowX === 'visible'
          && node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 0).map(node => node.className) }))
      inspected.push({ id, width, composition })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, id)
      if (id === 'business_accounts') await capture(id)
      console.log(`Inspected ${id} at ${width}`)
    }
    const { accountFlows } = await import('./accounts-flows.mjs')
    await accountFlows({ page, width, button, surface, screen, wait, start, click, capture, flows,
      final: mode === 'after' })
    await context.close()
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [])
  passed = true
} finally {
  await browser?.close()
  await server.close()
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify({ base, revision, tree, status,
    loadedRevision: mode === 'before' ? base : revision, changedProduct,
    mode, passed, inspected, captures, flows, errors, requests }, null, 2))
}

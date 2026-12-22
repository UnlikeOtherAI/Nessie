import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { NATIVE_FINANCE_SECTIONS, nativeFinanceSection } from '@nessie/screen-bar'

// Run against the Finance companion's synthetic operator and employee only.
assert.ok(!process.env.CI && process.env.NODE_ENV !== 'production')
const port = Number(process.env.NESSIE_ADMIN_PORT)
assert.ok(Number.isInteger(port) && port >= 1024 && port < 65536)
const origin = 'http://127.0.0.1:' + port
const shots = process.env.FINANCE_LIST_SHOTS_DIR
if (shots) await mkdir(shots, { recursive: true })
const desk = ['/finance', '/finance/live/me', '/finance/live/me?tab=payslips',
  '/finance/live/me?tab=details', '/finance/live/me?tab=time', '/finance/live/me/receipts/new']
const books = [
  '/finance', '/finance/live', '/finance/live/cash/receipts', '/finance/live/cash/receipts?tab=review',
  '/finance/live/cash/receipts/edit/receipt', '/finance/live/cash/accounts/edit/account',
  '/finance/live/cash/transactions/902e1ab8-8846-407e-88b6-548dfc982a82', '/finance/live/cash/operations',
  '/finance/live/cash/templates', '/finance/live/cash/suppliers/bills', '/finance/live/cash/reconciliation',
  '/finance/live/cash/reports', '/finance/live/general-ledger', '/finance/live/month-end', '/finance/live/compliance',
  '/finance/live/clients', '/finance/live/invoices?tab=drafts', '/finance/live/invoices/preparations',
  '/finance/live/invoices', '/finance/live/credits', '/finance/live/settlements',
  '/finance/live/payroll', '/finance/live/payroll/people', '/finance/live/payroll/time',
  '/admin/finance', '/admin/finance?section=entities', '/admin/finance?section=reporting', '/admin/finance?section=labels',
  '/admin/finance?section=issuer', '/admin/finance?section=ledger', '/admin/finance?section=access',
  '/admin/finance?section=payroll', '/admin/finance?section=employers',
]
// Test the full handoff, including query-only transitions that reuse the same pathname.
assert.deepEqual(new Set([...desk, ...books].map(path => nativeFinanceSection(path))), new Set(NATIVE_FINANCE_SECTIONS))

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })

async function visit(page, account = 'start') {
  await page.goto(origin + '/api/finance-journey/' + account, { waitUntil: 'domcontentloaded', timeout: 120_000 })
  await page.waitForURL(url => url.pathname.startsWith('/finance'))
}

async function hostedMenu() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' })
  page.setDefaultTimeout(120_000)
  try {
    if (shots) await page.addInitScript(() => localStorage.setItem('nessie.theme.choice', 'daylight'))
    await visit(page)
    const menu = page.locator('[data-nessie-finance-navigation]:visible')
    await menu.getByRole('link', { name: 'Receipts', exact: true }).waitFor()
    await menu.getByRole('link', { name: 'Invoices', exact: true }).waitFor()
    await menu.getByRole('link', { name: 'Finance settings', exact: true }).waitFor()
    if (shots) await page.screenshot({ path: join(shots, 'menu-web.png') })
    await menu.getByRole('link', { name: 'My pay and expenses', exact: true }).click()
    await page.waitForURL(url => url.pathname === '/finance/live/me')
    if (shots) {
      await page.getByRole('button', { name: 'Add receipt', exact: true }).waitFor()
      await page.screenshot({ path: join(shots, 'expenses-web.png') })
    }
  } finally { await page.close() }
}

async function verify(platform, account, formFactor = 'phone') {
  const viewport = formFactor === 'phone' ? { width: 390, height: 844 } : { width: 956, height: 440 }
  const page = await browser.newPage({ viewport, hasTouch: true })
  page.setDefaultTimeout(45_000)
  try {
    await visit(page, account)
    await page.addInitScript(({ platform, sections, formFactor }) => {
      window.__nessieNativeChatEpoch = 1
      window.__nessieNativeShell = {
        platform, app: 'nessie', formFactor, navigation: 'tabs',
        nativeFinance: sections, chatApiOrigin: location.origin,
        ...(platform === 'ios' ? { nativeClients: ['inbox'] } : { androidPages: 2 }),
      }
      window.__financeVisits = []
      window.ReactNativeWebView = {
        postMessage(raw) {
          const event = JSON.parse(raw)
          if (event.destination?.clientsStack) window.__financeSplit = event.destination.clientsSplit
          if (event.type !== 'nessie:chat-preview' || !event.owner || !event.path || !event.teamId) return
          const { owner, path, teamId } = event
          window.__financeVisits.push({ owner, path, teamId })
          queueMicrotask(() => window.dispatchEvent(new CustomEvent('nessie:native-chat-navigation', {
            detail: { owner, id: 'ready', value: '' },
          })))
        },
      }
    }, { platform, sections: NATIVE_FINANCE_SECTIONS, formFactor })
    await page.goto(origin + '/finance', { waitUntil: 'domcontentloaded' })
    const routes = account === 'employee' ? desk : books
    for (const path of routes) {
      if (path !== '/finance') await page.evaluate(value => {
        const { owner } = window.__financeVisits.at(-1)
        window.dispatchEvent(new CustomEvent('nessie:native-chat-navigation', {
          detail: { owner, id: 'navigate', value },
        }))
      }, path)
      try {
        await page.waitForFunction(expected => window.__financeVisits.at(-1)?.path === expected, path)
      } catch (error) {
        const last = await page.evaluate(() => window.__financeVisits?.at(-1)?.path)
        const here = new URL(page.url()).pathname
        throw new Error(`${platform} ${formFactor} expected ${path}, last handoff ${last}, page ${here}`, { cause: error })
      }
      assert.equal(new URL(page.url()).pathname, path.split('?')[0])
      if (formFactor === 'large-phone-landscape') assert.equal(await page.evaluate(() => window.__financeSplit), false)
    }
    if (formFactor === 'large-phone-landscape') {
      const settings = page.url()
      await page.setViewportSize({ width: 440, height: 956 })
      await page.evaluate(async () => {
        window.__nessieNativeShell = { ...window.__nessieNativeShell, formFactor: 'phone' }
        window.dispatchEvent(new Event('nessie:native-shell-info'))
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
      })
      assert.equal(page.url(), settings)
      assert.equal(await page.evaluate(() => window.__financeVisits.at(-1)?.path), routes.at(-1))
    }
    assert.equal(await page.evaluate(() => new Set(window.__financeVisits.map(row => row.teamId)).size), 1)
    console.log('Verified ' + platform + ' Finance handoff for ' + account + ' on ' + routes.length + ' routes')
  } finally { await page.close() }
}

try {
  await hostedMenu()
  for (const platform of ['ios', 'android']) {
    await verify(platform, 'start')
    await verify(platform, 'employee')
  }
  await verify('ios', 'start', 'large-phone-landscape')
} finally { await browser.close() }

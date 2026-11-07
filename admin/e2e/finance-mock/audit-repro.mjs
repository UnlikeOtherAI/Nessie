import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startFinanceMockServer } from './server.mjs'

// Local-only adversarial repro for the 2026-11-07 Finance mock review. Each case
// asserts the behaviour the authored scenario implies; a failing case is a
// confirmed defect, not a flaky render. Never wire this into CI.
const output = process.env.FINANCE_EVIDENCE_DIR
if (!output) throw new Error('Set FINANCE_EVIDENCE_DIR outside the worktree')
await mkdir(output, { recursive: true })

const cases = [
  {
    id: 'back-skips-transient-outcome', widths: [1280, 390], source: ['receipt_review', 'receipt_saved'],
    run: async ({ start, click, back }) => {
      await start('receipt_review')
      await click('Save changes', 'receipt_saved')
      await click('Continue reviewing', 'receipt_review')
      const landed = await back()
      return { pass: landed === 'review_queue', detail: `Back from receipt_review landed on ${landed}; authored Back is review_queue` }
    },
  },
  {
    id: 'back-never-reoffers-issue', widths: [1280, 390], source: ['invoice_draft', 'invoice_issue', 'invoice_issued'],
    run: async ({ start, click, back }) => {
      await start('invoice_draft')
      await click('Issue invoice', 'invoice_issue')
      await click('Issue invoice', 'invoice_issued')
      const landed = await back()
      return { pass: landed === 'invoices', detail: `Back from invoice_issued landed on ${landed}; authored Back is invoices` }
    },
  },
  {
    id: 'back-never-reoffers-payment', widths: [1280, 390], source: ['payment_new', 'payment_create', 'invoice_paid'],
    run: async ({ start, click, back }) => {
      await start('payment_new')
      await click('Record a new incoming payment', 'payment_create')
      await click('Record payment', 'invoice_paid')
      const landed = await back()
      return { pass: landed === 'invoices', detail: `Back from invoice_paid landed on ${landed}` }
    },
  },
  ...['agent_received', 'office_email_source'].map(screen => ({
    id: `single-back-${screen}`, widths: [1280, 390], source: [screen, `m_${screen}`],
    run: async ({ start, page }) => {
      await start(screen)
      // The responsive header keeps hidden measuring copies; count what is drawn.
      const count = await page.locator('[data-finance-screen] button').evaluateAll(buttons => buttons
        .filter(button => /^Back/.test(button.getAttribute('aria-label') || button.innerText.trim()))
        .filter(button => button.checkVisibility({ visibilityProperty: true, opacityProperty: true })).length)
      return { pass: count === 1, detail: `${count} Back controls; the source shows exactly one per state` }
    },
  })),
  ...[['retail_receipts', 'Receipts', 'retail_receipts'], ['retail_transactions', 'Invoices', 'retail_invoices'],
    ['readonly_receipts', 'Receipts', 'readonly_receipts'], ['readonly_finance', 'Transactions', 'readonly_finance']]
    .map(([screen, item, expected]) => ({
      id: `menu-keeps-scenario-${screen}`, widths: [1280], source: [screen, expected],
      run: async ({ start, page, current }) => {
        await start(screen)
        await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: item, exact: true }).click()
        await page.waitForTimeout(500)
        const landed = await current()
        return { pass: landed === expected, detail: `${item} from ${screen} opened ${landed}; its authored menu opens ${expected}` }
      },
    })),
  {
    id: 'phone-agent-identity-follows-request', widths: [390], source: ['m_agent_personal', 'm_receipts', 'm_agent_request', 'm_agent_received'],
    run: async ({ start, click, page }) => {
      await start('agent_personal')
      await click('Send message', 'agent_received')
      // A reload would reset the in-memory mock; open Receipts in the same tab.
      await page.evaluate(() => window.__fixtureOpenRoute('/finance/receipts'))
      await page.locator('[data-finance-screen="receipts"]').waitFor()
      await page.getByRole('button', { name: 'Help / chat', exact: true }).first().click()
      await page.getByRole('dialog').getByRole('button', { name: 'Ask agent', exact: true }).click()
      await page.locator('[data-finance-screen="agent_request"]').waitFor()
      const userMessage = 'Které účtenky mám zkontrolovat? 金曜日の領収書も pls'
      await page.getByLabel('Message', { exact: true }).fill(userMessage)
      await click('Send message', 'agent_received')
      const text = await page.locator('[data-finance-screen]').innerText()
      const agent = text.split('\n').map(line => line.trim()).filter(Boolean)
      const actor = agent[agent.indexOf('Agent:') + 1]
      const message = text.includes(userMessage)
      return { pass: actor === 'CFO' && message,
        detail: `Conversation opened from the CFO request names "${actor}"; sent text echoed: ${message}` }
    },
  },
  ...['card_payment_recorded', 'import_duplicate_included', 'calendar_power_payment'].map(screen => ({
    id: `phone-title-complete-${screen}`, widths: [390], source: [`m_${screen}`],
    run: async ({ start, page, title }) => {
      await start(screen)
      const heading = page.locator('h1', { hasText: title(screen).slice(0, 12) }).first()
      const fit = await heading.evaluate(node => ({ sw: node.scrollWidth, cw: node.clientWidth }))
      return { pass: fit.sw <= fit.cw + 1, detail: `"${title(screen)}" needs ${fit.sw}px, has ${fit.cw}px` }
    },
  })),
  {
    id: 'phone-finance-menu-uses-shared-root', widths: [390], source: ['m_receipts', 'm_finance_menu'],
    run: async ({ start, page }) => {
      await start('receipts')
      await page.getByRole('button', { name: 'Finance menu', exact: true }).click()
      const menu = page.getByRole('navigation', { name: 'Finance', exact: true })
      await menu.waitFor()
      const target = await menu.getByRole('link', { name: 'Receipts', exact: true }).getAttribute('href')
      return { pass: target === '/finance/receipts', detail: `Shared contextual menu owns Receipts: ${target}` }
    },
  },
  {
    id: 'message-composer-shows-prefilled-body', widths: [1280, 390], source: ['agent_send'],
    run: async ({ start, page }) => {
      await start('agent_send')
      const body = await page.getByLabel('Message', { exact: true }).evaluate(node => ({
        multiline: node.tagName === 'TEXTAREA', visible: node.scrollHeight <= node.clientHeight + 1,
      }))
      return { pass: body.multiline && body.visible, detail: JSON.stringify(body) }
    },
  },
  {
    id: 'upload-distinguishes-local-and-sample-files', widths: [1280, 390], source: ['upload'],
    run: async ({ start, page }) => {
      await start('upload')
      await page.locator('input[type="file"]').setInputFiles({ name: 'my-local-file.pdf',
        mimeType: 'application/pdf', buffer: Buffer.from('%PDF mock input') })
      const notice = await page.getByRole('status').filter({ hasText: 'This mock continues with the sample files' }).count()
      const samples = await page.getByRole('heading', { name: 'Sample files used by this mock', exact: true }).count()
      return { pass: notice === 1 && samples === 1, detail: `Local-only notice: ${notice}; sample section: ${samples}` }
    },
  },
  {
    id: 'failure-alert-is-announced-as-alert', widths: [1280, 390], source: ['receipt_failed'],
    run: async ({ start, page }) => {
      await start('receipt_failed')
      const roles = await page.getByText('The image could not be read', { exact: false }).first()
        .evaluate(node => node.closest('[role]')?.getAttribute('role') ?? 'none')
      return { pass: roles === 'alert', detail: `The authored error alert has role=${roles}` }
    },
  },
]

const titles = (await import('../../src/components/features/finance/data/manifest.json', { with: { type: 'json' } })).default.titles
const server = await startFinanceMockServer()
const browser = await launchBrowser()
const results = []
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const requests = []
    for (const item of cases.filter(entry => entry.widths.includes(width))) {
      const page = await context.newPage()
      page.setDefaultTimeout(20_000)
      page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
      const current = () => page.locator('[data-finance-screen]').first().getAttribute('data-finance-screen')
      const settle = async id => {
        await page.locator(`[data-finance-screen="${id}"]`).waitFor()
        await page.getByRole('status').filter({ hasText: 'Loading mock screen' }).waitFor({ state: 'detached' })
      }
      const helpers = {
        page, current, title: id => titles[id],
        start: async id => { await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}`, { timeout: 180_000 }); await settle(id) },
        click: async (label, destination) => {
          await page.locator('[data-finance-screen]').getByRole('button', { name: label, exact: true }).first().click()
          await settle(destination)
        },
        back: async () => {
          await page.locator('[data-finance-screen]').getByRole('button', { name: /^Back/ }).first().click()
          await page.waitForTimeout(500)
          return current()
        },
      }
      try {
        const outcome = await item.run(helpers)
        results.push({ id: item.id, width, source: item.source, ...outcome })
        await page.screenshot({ path: resolve(output, `${item.id}-${width}.png`), fullPage: true, animations: 'disabled' })
      } catch (error) {
        results.push({ id: item.id, width, source: item.source, pass: false, detail: String(error).split('\n')[0] })
      }
      await page.close()
    }
    results.push({ id: 'no-backend-requests', width, source: [], pass: requests.length === 0, detail: `${requests.length} /api/ requests` })
    await context.close()
  }
} finally {
  await browser.close()
  await server.close()
}
await writeFile(resolve(output, 'audit-repro-results.json'),
  JSON.stringify({ revision: process.env.FINANCE_SOURCE_REVISION, results }, null, 2))
for (const result of results) console.log(`${result.pass ? 'PASS' : 'FAIL'} ${result.width} ${result.id}: ${result.detail}`)
const failed = results.filter(result => !result.pass).length
console.log(`${failed} of ${results.length} Finance audit cases reproduce a defect`)
process.exitCode = failed ? 1 : 0

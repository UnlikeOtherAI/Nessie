import { respondBillingShell, captureBillingState } from '../billing-organisation/shell.mjs'
import assert from 'node:assert/strict'
import { enforceHostedBillingPolicy } from '../billing-cycles/hosted-policy.mjs'
import { verifyDocumentRecovery } from '../billing-cycles/document-recovery.mjs'
import { organisationOverview } from '../billing-organisation/fixtures.mjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  billingCustomerInvoiceDetailV1ConformanceFixture,
  billingCustomerInvoicesListV1ConformanceFixture,
} from '@unlikeotherai/billing-statement-protocol'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

const proofDir = process.env.NESSIE_BILLING_INVOICE_PROOF_DIR
  ?? '/Users/dictator/Documents/Codex/2026-10-04/token-billing-proof/nessie/invoices'
const packageRoot = new URL('../../../packages/billing-statement-protocol/', import.meta.url)
const creditsFixture = JSON.parse(await readFile(new URL('fixtures/billing-credits-v1.example.json', packageRoot)))
const statementFixture = JSON.parse(await readFile(new URL('fixtures/billing-statement-v2.example.json', packageRoot)))
const addonsFixture = JSON.parse(await readFile(new URL('fixtures/billing-recurring-addons-v1.example.json', packageRoot)))
const creditNote = JSON.parse(await readFile(new URL('../../../api/test/fixtures/nessie-credit-note-invoice.json',
  import.meta.url)))
const subject = { product: 'nessie', organisation_id: ids.org,
  team_id: ids.team, user_id: ids.user }
const credits = { ...creditsFixture,
  storefront: { ...creditsFixture.storefront, identifier: 'nessie' },
  subject: { ...creditsFixture.subject,
    user_id: ids.user, organisation_id: ids.org, team_id: ids.team },
}
const statement = { ...statementFixture,
  product: { ...statementFixture.product, identifier: 'nessie' },
  subject: { ...statementFixture.subject,
    user_id: ids.user, organisation_id: ids.org, team_id: ids.team },
}
const detail = {
  ...billingCustomerInvoiceDetailV1ConformanceFixture,
  scope: { ...billingCustomerInvoiceDetailV1ConformanceFixture.scope,
    organisation_id: ids.org, team_id: ids.team },
  document: { ...billingCustomerInvoiceDetailV1ConformanceFixture.document,
    download_action: { ...billingCustomerInvoiceDetailV1ConformanceFixture.document.download_action,
      body: { ...billingCustomerInvoiceDetailV1ConformanceFixture.document.download_action.body,
        ...subject } } },
}
const list = { ...billingCustomerInvoicesListV1ConformanceFixture, subject,
  invoices: billingCustomerInvoicesListV1ConformanceFixture.invoices.map((invoice) => ({
    ...invoice, scope: { ...invoice.scope, organisation_id: ids.org, team_id: ids.team },
  })) }
const refunded = (amount, amountMinor) => ({ ...detail.totals.refunded_amount,
  amount, amount_minor: amountMinor, display: `US$${amount}` })
const partialRefund = { ...detail, invoice_id: `${detail.invoice_id}_partial`,
  number: 'UOA-2026-000003',
  status: 'partially_refunded', totals: { ...detail.totals, refunded_amount: refunded('10', '1000') } }
const fullRefund = { ...detail, invoice_id: `${detail.invoice_id}_full`,
  number: 'UOA-2026-000004',
  status: 'refunded', totals: { ...detail.totals, refunded_amount: refunded('50', '5000') } }
const refundList = { ...list, invoices: [
  ...list.invoices,
  ...[partialRefund, fullRefund].map((invoice) => ({ ...list.invoices[0],
    invoice_id: invoice.invoice_id, number: invoice.number, status: invoice.status, totals: invoice.totals })),
] }
const noteList = { ...list, charge_month: creditNote.charge_month, next_cursor: null,
  invoices: [{ invoice_id: creditNote.invoice_id, kind: creditNote.kind,
    status: creditNote.status, number: creditNote.number,
    charged_at: creditNote.charged_at, charge_month: creditNote.charge_month,
    payments_in_charge_month: creditNote.payments_in_charge_month,
    issued_at: creditNote.issued_at, scope: creditNote.scope,
    product_identifiers: creditNote.product_identifiers,
    totals: creditNote.totals, document_available: creditNote.document_available }] }

const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  await mkdir(proofDir, { recursive: true })
  const results = []
  for (const viewport of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    for (const [palette, theme] of [['light', 'daylight'], ['dark', 'midnight']]) {
      const context = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, locale: 'en-GB', acceptDownloads: true })
      await enforceHostedBillingPolicy(context, ADMIN_URL)
      await context.addInitScript((selectedTheme) => {
        window.localStorage.setItem('nessie.admin.token', 'invoice-fixture')
        window.localStorage.setItem('nessie.theme.choice', selectedTheme)
      }, theme)
      const shell = createSidebarMenuFixtures({ session: (account) => ({ ...account,
        user: { ...account.user, preferences: { ...account.user.preferences, theme } },
      }) })
      const apiRequests = []
      let historyPending = false
      await context.route('**/api/**', async (route) => {
        const url = new URL(route.request().url())
        const path = url.pathname
        if (path === '/api/v1/billing-platform/billing/capability') return route.fulfill({ json: { data: {
          canManageBilling: true, canReadTeamUsage: false, canReadStatement: true,
          scope: { organisationId: ids.org, teamId: ids.team, tokenVersion: 7, userId: ids.user },
        } } })
        if (path === '/api/v1/billing-platform/billing/credits') return route.fulfill({ json: { data: credits } })
        if (path === '/api/v1/billing-platform/billing/overview') return route.fulfill({ json: { data: organisationOverview({ credits, statement, subject }) } })
        if (path === '/api/v1/billing-platform/billing/statement') return route.fulfill({ json: { data: statement } })
        if (path === '/api/v1/billing-platform/billing/recurring-addons') return route.fulfill({ json: { data: addonsFixture.recurring_addons } })
        if (path === '/api/v1/billing-platform/billing/invoices') {
          apiRequests.push({ method: route.request().method(), path,
            query: Object.fromEntries(url.searchParams) })
          if (historyPending) return route.fulfill({ status: 409, json: { error: {
            code: 'BILLING_ADDON_HISTORY_RECONCILIATION_REQUIRED', message: 'Invoice history is awaiting reconciliation.',
          } } })
          return route.fulfill({ json: { data: url.searchParams.get('charge_month') === creditNote.charge_month
            ? noteList : refundList } })
        }
        if (path === '/api/v1/billing-platform/billing/invoices/detail') {
          apiRequests.push({ method: route.request().method(), path,
            query: Object.fromEntries(url.searchParams) })
          const invoiceId = url.searchParams.get('invoice_id')
          return route.fulfill({ json: { data: invoiceId === creditNote.invoice_id
            ? creditNote : invoiceId === partialRefund.invoice_id ? partialRefund
              : invoiceId === fullRefund.invoice_id ? fullRefund : detail } })
        }
        if (path === '/api/v1/billing-platform/billing/invoices/download') {
          const body = route.request().postDataJSON()
          apiRequests.push({ method: route.request().method(), path, body })
          return route.fulfill({ status: 200, body: Buffer.from('%PDF-1.4\n%%EOF'),
            headers: { 'content-type': 'application/pdf',
              'content-disposition': 'attachment; filename="invoice-fixture.pdf"' } })
        }
        return respondBillingShell(route, shell)
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.stack ?? String(error)))
      page.on('console', (message) => {
        // The production policy also blocks Vite's development-only HMR socket.
        const blockedDevSocket = ['localhost', '127.0.0.1'].some((host) => message.text()
          .startsWith(`Connecting to 'ws://${host}:${new URL(ADMIN_URL).port}/?token=`))
          && message.text().includes('Content Security Policy directive: "connect-src ')
        const expectedHistoryHold = message.text()
          === 'Failed to load resource: the server responded with a status of 409 (Conflict)'
          && new URL(message.location().url || ADMIN_URL).pathname === '/api/v1/billing-platform/billing/invoices'
        if (message.type() === 'error' && !message.text().includes('/api/v1/messaging/activity?token=')
          && !message.text().includes('WebSocket connection') && !message.text().startsWith('[vite]')
          && !blockedDevSocket && !expectedHistoryHold) {
          errors.push(message.text())
        }
      })
      await page.goto(`${ADMIN_URL}/admin/billing/invoices`, { waitUntil: 'domcontentloaded' })
      try {
        await page.getByRole('heading', { name: 'Invoices and payments' }).waitFor({ timeout: 10_000 })
        await page.locator('input[type="month"]').fill(list.charge_month)
        await page.getByText('Paid this month US$50').first().waitFor({ timeout: 10_000 })
      } catch (error) {
        await writeFile(resolve(proofDir, `${viewport.name}-${palette}-diagnostic.txt`),
          `${page.url()}\n${await page.locator('body').innerText()}\n${errors.join('\n')}`)
        throw error
      }
      await page.getByText('Legal document pending').first().waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      await captureBillingState(page, resolve(proofDir, `${viewport.name}-${palette}-list.png`))
      await page.getByRole('button', { name: 'View invoice' }).first().click()
      await page.getByText('Credits purchased 50,000').waitFor()
      await captureBillingState(page, resolve(proofDir, `${viewport.name}-${palette}-detail.png`))
      const downloadPromise = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Download legal invoice PDF' }).click()
      const download = await downloadPromise
      const file = resolve(proofDir, `${viewport.name}-${palette}-invoice.pdf`)
      await download.saveAs(file)
      assert.match((await readFile(file)).toString(), /^%PDF-/u)
      assert.deepEqual(apiRequests.at(-1), { method: 'POST', path: '/api/v1/billing-platform/billing/invoices/download',
        body: { invoice_id: detail.invoice_id, document_id: detail.document.document_id } })
      historyPending = true
      await page.getByRole('button', { name: 'All invoices' }).click()
      const pending = page.getByRole('status').filter({ hasText: 'Invoice history is being reconciled.' })
      await pending.waitFor()
      assert.equal(await page.getByText('No charges were recorded in this month.').count(), 0)
      assert.equal(await page.getByText('Invoices could not be loaded. Try again.').count(), 0)
      await captureBillingState(page, resolve(proofDir, `${viewport.name}-${palette}-history-pending.png`), pending)
      // A list hold does not hide an already confirmed invoice or stop its detail read.
      await page.getByRole('button', { name: 'View invoice' }).first().click()
      await page.getByText('Credits purchased 50,000').waitFor()
      await page.getByRole('button', { name: 'All invoices' }).click()
      await pending.waitFor()
      historyPending = false
      await page.getByRole('button', { name: 'Refresh history', exact: true }).click()
      await pending.waitFor({ state: 'hidden' })
      assert.equal(apiRequests.filter((request) => request.method === 'POST').length, 1,
        'refreshing held history must not initiate or retry a payment')
      await page.getByRole('button', { name: 'View invoice' }).nth(2).click()
      await page.getByText('Partially refunded').waitFor()
      await page.getByText('Refunded US$10').waitFor()
      await captureBillingState(page, resolve(proofDir, `${viewport.name}-${palette}-partial-refund.png`))
      await page.getByRole('button', { name: 'All invoices' }).click()
      await page.getByRole('button', { name: 'View invoice' }).nth(3).click()
      await page.getByText('Refunded US$50').waitFor()
      await captureBillingState(page, resolve(proofDir, `${viewport.name}-${palette}-full-refund.png`))
      await page.getByRole('button', { name: 'All invoices' }).click()
      await page.locator('input[type="month"]').fill(creditNote.charge_month)
      await page.getByRole('button', { name: 'View credit note' }).click()
      await page.getByText('Credit note amount $1.56').waitFor()
      await page.getByText('Credit owed $0.6').waitFor()
      assert.equal(await page.getByText('Full invoice gross').count(), 0)
      await captureBillingState(page, resolve(proofDir, `${viewport.name}-${palette}-credit-note.png`))
      const noteDownloadPromise = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Download credit note PDF' }).click()
      const noteDownload = await noteDownloadPromise
      const noteFile = resolve(proofDir, `${viewport.name}-${palette}-credit-note.pdf`)
      await noteDownload.saveAs(noteFile)
      assert.match((await readFile(noteFile)).toString(), /^%PDF-/u)
      assert.deepEqual(apiRequests.at(-1), { method: 'POST', path: '/api/v1/billing-platform/billing/invoices/download',
        body: { invoice_id: creditNote.invoice_id, document_id: creditNote.document.document_id } })
      assert.deepEqual(errors, [])
      await page.getByRole('button', { name: 'All invoices' }).click()
      await verifyDocumentRecovery(page, { kind: 'invoices', proofDir, label: `${viewport.name}-${palette}`,
        ready: () => page.getByRole('button', { name: /View invoice|View credit note/u }).first().waitFor() })
      results.push({ viewport: viewport.name, palette, page: page.url(),
        download: file, creditNoteDownload: noteFile, requests: apiRequests })
      await context.close()
    }
  }
  await writeFile(resolve(proofDir, 'evaluation.json'), JSON.stringify(results, null, 2))
  console.log(`Billing invoice fixture passed ${results.length} viewport/palette cases; ${proofDir}`)
} finally {
  await browser?.close()
  await stopProcess(admin)
}

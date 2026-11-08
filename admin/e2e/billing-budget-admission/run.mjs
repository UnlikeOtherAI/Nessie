import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

const proofDir = process.env.NESSIE_BILLING_BUDGET_PROOF_DIR
  ?? '/Users/dictator/Documents/Codex/2026-10-04/token-billing-proof/nessie/budget-admission'
const heldRun = '33333333-3333-4333-8333-000000000099'
const budget = { schema_version: 1, product: 'nessie',
  organization_id: ids.org, team_id: ids.team, budgets: [] }
const scope = { organisationId: ids.org, teamId: ids.team,
  tokenVersion: 7, userId: ids.user }

const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  await mkdir(proofDir, { recursive: true })
  for (const viewport of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    for (const [label, theme] of [['light', 'daylight'], ['dark', 'midnight']]) {
      const context = await browser.newContext({ viewport, locale: 'en-GB' })
      await context.addInitScript((selectedTheme) => {
        window.localStorage.setItem('nessie.admin.token', 'sidebar-menus-fixture')
        window.localStorage.setItem('nessie.theme.choice', selectedTheme)
      }, theme)
      const shell = createSidebarMenuFixtures()
      let retried = false
      let manager = true
      const requests = []
      const budgetWrites = []
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/billing/capability') return route.fulfill({ json: { data: {
          canManageBilling: manager, canReadTeamUsage: false, canReadStatement: manager, scope,
        } } })
        if (path === '/api/billing/credit-budgets') {
          if (route.request().method() === 'PUT') {
            budgetWrites.push(route.request().postDataJSON())
          }
          return route.fulfill({ json: { data: budget } })
        }
        if (path === '/api/storage/quotas') {
          return route.fulfill({ json: { data: { quotas: [] } } })
        }
        if (path === '/api/billing/credit-budgets/held-runs') {
          return route.fulfill({ json: { data: { runs: [{
            run_id: heldRun, enqueued_at: '2026-10-04T20:00:00.000Z',
            limit_credits: '12.125', status: retried ? 'preparing' : 'needs_reauthorization',
            conversation: { channel_id: ids.general, thread_id: ids.designReview,
              title: 'Plan the next run' },
          }] } } })
        }
        if (path === `/api/billing/credit-budgets/held-runs/${heldRun}/retry`) {
          requests.push({ method: route.request().method(), path })
          retried = true
          return route.fulfill({ json: { data: { status: 'preparing' } } })
        }
        return shell.respond(route)
      })
      const page = await context.newPage()
      const pageErrors = []
      page.on('pageerror', (error) => { pageErrors.push(error.stack ?? String(error)) })
      page.on('console', (message) => {
        if (message.type() === 'error') pageErrors.push(message.text())
      })
      await page.goto(`${ADMIN_URL}/admin/usage`)
      try {
        await page.getByRole('heading', { name: 'Held runs' }).waitFor()
      } catch (error) {
        await writeFile(resolve(proofDir, `${viewport.name}-${label}-diagnostic.txt`),
          `${page.url()}\n${await page.locator('body').innerText()}\n${pageErrors.join('\n')}`)
        throw error
      }
      await page.getByText('12.125 credit cap').waitFor()
      assert.equal(await page.evaluate(() =>
        document.documentElement.scrollWidth <= innerWidth), true)
      if (viewport.name === 'mobile') {
        await page.screenshot({ fullPage: true,
          path: resolve(proofDir, `${viewport.name}-${label}-top.png`) })
      }
      await page.getByRole('button', { name: 'Try again', exact: true }).scrollIntoViewIfNeeded()
      await page.screenshot({ fullPage: true,
        path: resolve(proofDir, `${viewport.name}-${label}-held.png`) })
      await page.getByRole('button', { name: 'Try again', exact: true }).click()
      await page.getByText('Preparing').waitFor()
      assert.deepEqual(requests, [{ method: 'POST',
        path: `/api/billing/credit-budgets/held-runs/${heldRun}/retry` }])
      await page.screenshot({ fullPage: true,
        path: resolve(proofDir, `${viewport.name}-${label}-preparing.png`) })

      manager = false
      await page.reload()
      await page.getByRole('heading', { name: 'Credit budgets' }).waitFor()
      assert.equal(await page.getByRole('option', { name: 'Organisation' }).count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Delete' }).count(), 0)
      await page.screenshot({ fullPage: true,
        path: resolve(proofDir, `${viewport.name}-${label}-member.png`) })
      await page.getByRole('textbox', { name: 'Run ID' }).fill(heldRun)
      await page.getByRole('textbox', { name: 'Credit limit', exact: true }).fill('8.25')
      await page.getByRole('button', { name: 'Add budget' }).click()
      await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
      assert.equal(budgetWrites.length, 1)
      assert.equal(budgetWrites[0]?.scope_type, 'run')
      assert.equal(budgetWrites[0]?.scope_id, heldRun)
      assert.equal(budgetWrites[0]?.period, 'per_run')
      assert.equal(budgetWrites[0]?.mode, 'enforce')
      assert.equal(budgetWrites[0]?.limit_credits, '8.25')
      await writeFile(resolve(proofDir, `${viewport.name}-${label}-content.txt`),
        await page.locator('body').innerText())

      await page.goto(`${ADMIN_URL}/channels/new`)
      const editor = page.locator('[contenteditable="true"][data-placeholder="Message"]')
      await editor.fill('Plan the next run')
      const capInput = page.getByRole('textbox', { name: 'Run credit cap (optional)' })
      try {
        await capInput.fill('12.125')
      } catch (error) {
        await writeFile(resolve(proofDir, `${viewport.name}-${label}-composer-diagnostic.txt`),
          `${page.url()}\n${await page.locator('body').innerText()}\n${pageErrors.join('\n')}`)
        await page.screenshot({ fullPage: true,
          path: resolve(proofDir, `${viewport.name}-${label}-composer-diagnostic.png`) })
        throw error
      }
      assert.equal(await capInput.inputValue(), '12.125')
      await page.screenshot({ fullPage: true,
        path: resolve(proofDir, `${viewport.name}-${label}-composer-cap.png`) })
      await context.close()
    }
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}

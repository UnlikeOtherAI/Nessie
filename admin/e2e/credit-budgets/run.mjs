import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

const proofDir = process.env.NESSIE_CREDIT_BUDGET_PROOF_DIR
  ?? '/Users/dictator/Documents/Codex/2026-10-04/token-billing-proof/nessie/credit-budgets'
const budget = {
  policy_id: 'credit-budget-team', version: 2,
  scope_type: 'team', scope_id: ids.team, period: 'monthly', mode: 'enforce',
  limit_credits: '1000.25', warn_threshold_percent: 80,
  block_humans_when_over: true, degrade_model: null, degrade_provider: null,
  spent_credits: '350.125', held_credits: '25.5', remaining_credits: '624.625',
  percent_used: 37.56, evidence_complete: true,
  effective_window_start: '2026-10-01T00:00:00.000Z',
  effective_window_end: '2026-11-01T00:00:00.000Z',
}
const list = { schema_version: 1, product: 'nessie', organization_id: ids.org,
  team_id: ids.team, budgets: [budget] }
const capability = { canManageBilling: true, canReadTeamUsage: false, canReadStatement: true,
  scope: { organisationId: ids.org, teamId: ids.team, tokenVersion: 7, userId: ids.user } }

/** Wait until the route has recorded `count` budget writes. */
const expectWrites = async (writes, count) => {
  for (let waited = 0; writes.length < count && waited < 10_000; waited += 50) {
    await new Promise((settle) => { setTimeout(settle, 50) })
  }
  assert.equal(writes.length, count)
}

const server = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  await mkdir(proofDir, { recursive: true })
  for (const viewport of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    for (const [palette, theme] of [['light', 'daylight'], ['dark', 'midnight']]) {
      const context = await browser.newContext({ viewport, locale: 'en-GB' })
      await context.addInitScript((value) => {
        localStorage.setItem('nessie.admin.token', 'sidebar-menus-fixture')
        localStorage.setItem('nessie.theme.choice', value)
      }, theme)
      const shell = createSidebarMenuFixtures()
      const writes = []
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/billing/capability') return route.fulfill({ json: { data: capability } })
        if (path === '/api/billing/credit-budgets') {
          if (route.request().method() === 'PUT') writes.push(route.request().postDataJSON())
          return route.fulfill({ json: { data: list } })
        }
        if (path === '/api/billing/credit-budgets/held-runs') return route.fulfill({ json: {
          data: { runs: [{ run_id: ids.exec, enqueued_at: '2026-10-05T09:00:00.000Z',
            limit_credits: '12', status: 'needs_reauthorization',
            conversation: { channel_id: ids.general, thread_id: ids.designReview,
              title: 'Draft the customer reply' } }, {
            run_id: ids.leadership, enqueued_at: '2026-10-05T08:00:00.000Z',
            limit_credits: '8', status: 'needs_reauthorization', conversation: null,
          }] },
        } })
        if (path === '/api/storage/quotas') return route.fulfill({ json: { data: { quotas: [
          { scopeType: 'team', scopeId: ids.team, name: 'Selected team',
            limitBytes: '10737418240', usedBytes: '2147483648' },
        ] } } })
        return shell.respond(route)
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(`${ADMIN_URL}/admin/usage`)
      await page.getByRole('heading', { name: 'Credit budgets' }).waitFor()
      // A budget's rule and cap are edited in its row and save as they change.
      const cap = page.getByRole('textbox', { name: 'Credit limit for Selected team · Monthly' })
      assert.equal(await cap.inputValue(), '1000.25')
      await page.getByText('624.625 remaining').waitFor()
      assert.equal(await page.getByRole('button', { name: /^Save/u }).count(), 0)
      await page.getByRole('heading', { name: 'Storage quotas' }).waitFor()
      await page.getByText('Draft the customer reply').waitFor()
      assert.match(await page.getByRole('link', { name: 'Open conversation' }).getAttribute('href'),
        /\/channels\/[^/]+\/threads\/[^/]+/u)
      assert.equal(await page.getByRole('button', { name: 'Try again' }).count(), 1)
      assert.equal(await page.getByRole('option', { name: /Warn only|fallback model/iu }).count(), 0)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      const visible = await page.locator('body').innerText()
      assert.doesNotMatch(visible, /tokens|provider.cost|markup|estimated dollars/iu)
      assert.deepEqual(errors, [])
      const newLimit = page.getByLabel('Credit limit').last()
      if (!process.argv.includes('--before')) {
        await page.getByRole('button', { name: 'Add budget' }).click()
        assert.equal(await newLimit.getAttribute('aria-invalid'), 'true')
        const errorId = await newLimit.getAttribute('aria-describedby')
        assert.ok(errorId)
        const inlineError = page.locator(`#${errorId}`)
        assert.equal(await inlineError.getAttribute('role'), 'alert')
        assert.match(await inlineError.getAttribute('class') ?? '', /text-xs/u)
        assert.match(await inlineError.getAttribute('class') ?? '', /text-\[color:var\(--danger-text\)\]/u)
      }
      assert.equal(writes.length, 0)
      await newLimit.scrollIntoViewIfNeeded()
      await page.screenshot({ path: resolve(proofDir, `${viewport.name}-light-credit-limit-invalid.png`) })
      await page.screenshot({ fullPage: true,
        path: resolve(proofDir, `${viewport.name}-${palette}.png`) })
      await writeFile(resolve(proofDir, `${viewport.name}-${palette}-content.txt`), visible)
      await page.getByText('Draft the customer reply').scrollIntoViewIfNeeded()
      await page.screenshot({ path: resolve(proofDir,
        `${viewport.name}-${palette}-held.png`) })
      await page.getByRole('heading', { name: 'Storage quotas' }).scrollIntoViewIfNeeded()
      await page.screenshot({ path: resolve(proofDir,
        `${viewport.name}-${palette}-storage.png`) })
      if (viewport.name === 'desktop' && palette === 'light') {
        // Leaving the cap writes the whole budget over the version it was read at.
        await cap.fill('1200')
        await cap.press('Tab')
        await expectWrites(writes, 1)
        assert.equal(writes[0].scope_type, 'team')
        assert.equal(writes[0].limit_credits, '1200')
        assert.equal(writes[0].expected_version, 2)
        await page.screenshot({ path: resolve(proofDir, `${viewport.name}-${palette}-edited.png`) })
        // A new budget does not exist until Add budget.
        await page.getByLabel('Scope', { exact: true }).selectOption('project')
        await page.getByLabel('Project', { exact: true }).selectOption(ids.delivery)
        await newLimit.fill('700.5')
        await page.getByRole('button', { name: 'Add budget' }).click()
        await expectWrites(writes, 2)
        assert.equal(writes[1].scope_type, 'project')
        assert.equal(writes[1].scope_id, ids.delivery)
        assert.equal(writes[1].limit_credits, '700.5')
        assert.equal(Object.hasOwn(writes[1], 'block_humans_when_over'), false)
      }
      await context.close()
    }
  }
  console.log(`Nessie credit budget visual proof: ${proofDir}`)
} finally {
  await browser?.close()
  await stopProcess(server)
}

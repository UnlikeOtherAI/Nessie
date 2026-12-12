import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

const proofDir = process.env.NESSIE_BILLING_BUDGET_PROOF_DIR
  ?? join(tmpdir(), 'nessie-credit-budgets')
// An older budget UnlikeOtherAI still holds: it stops paid work at its cap.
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
      const asked = []
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        asked.push(path)
        if (path === '/api/v1/billing-platform/billing/capability') return route.fulfill({ json: { data: capability } })
        if (path === '/api/v1/billing-platform/billing/credit-budgets') {
          if (route.request().method() === 'PUT') writes.push(route.request().postDataJSON())
          return route.fulfill({ json: { data: list } })
        }
        if (path === '/api/v1/billing-platform/storage/quotas') return route.fulfill({ json: { data: { quotas: [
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
      await page.getByText('Credit budgets never stop paid work.').waitFor()
      await page.getByText('624.625 remaining').waitFor()
      // The older stopping budget is named as such and offers only rules that never stop work.
      await page.getByText('This older budget stops paid work at its cap.').waitFor()
      const rule = page.getByRole('combobox', { name: 'Rule for Selected team · Monthly' })
      assert.equal(await rule.inputValue(), 'enforce')
      const offered = await rule.locator('option:not([disabled])').allTextContents()
      assert.deepEqual(offered, ['Inherit', 'No cap at this scope'])
      assert.equal(await page.getByText('Stop paid work at the cap').count(), 0)
      // No cap is created here and no run waits for one.
      assert.equal(await page.getByRole('button', { name: 'Add budget' }).count(), 0)
      assert.equal(await page.getByText('Held runs').count(), 0)
      assert.equal(asked.some((path) => path.includes('held-runs')), false)
      await page.getByRole('heading', { name: 'Storage quotas' }).waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      const visible = await page.locator('body').innerText()
      assert.doesNotMatch(visible, /tokens|provider.cost|markup|estimated dollars/iu)
      assert.deepEqual(errors, [])
      assert.equal(writes.length, 0)
      await page.screenshot({ fullPage: true,
        path: resolve(proofDir, `${viewport.name}-${palette}.png`) })
      await writeFile(resolve(proofDir, `${viewport.name}-${palette}-content.txt`), visible)
      if (viewport.name === 'desktop' && palette === 'light') {
        // Choosing a rule replaces the older budget over the version it was read at.
        await rule.selectOption('unlimited')
        await expectWrites(writes, 1)
        assert.equal(writes[0].scope_type, 'team')
        assert.equal(writes[0].mode, 'unlimited')
        assert.equal(writes[0].limit_credits, null)
        assert.equal(writes[0].expected_version, 2)
        assert.equal(Object.hasOwn(writes[0], 'block_humans_when_over'), false)
        await page.screenshot({ path: resolve(proofDir, `${viewport.name}-${palette}-replaced.png`) })
      }
      await context.close()
    }
  }
  console.log(`Nessie credit budget visual proof: ${proofDir}`)
} finally {
  await browser?.close()
  await stopProcess(server)
}

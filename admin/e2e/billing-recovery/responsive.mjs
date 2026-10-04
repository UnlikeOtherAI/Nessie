// Real shared surfaces at their constrained widths; HTTP remains synthetic.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { ids } from '../sidebar-menus/fixtures.mjs'

const copy = async (locale, namespace) => JSON.parse(await readFile(resolve(
  REPO_ROOT, `admin/src/i18n/locales/${locale}/${namespace}.json`,
), 'utf8'))

const assertLayout = async (page, touch, description) => {
  const layout = await page.evaluate(() => {
    const region = document.querySelector('[role="dialog"]') ?? document.querySelector('.admin-page-body')
    if (!region) return null
    const controls = [...region.querySelectorAll('button, [role="radio"], [role="tab"], input[type="radio"]')]
    return {
      overflow: region.scrollWidth > region.clientWidth + 1,
      small: controls.flatMap((control) => {
        // A card radio's label is the visible clickable target.
        const target = control.matches('input[type="radio"]') ? control.closest('label') : control
        const box = target.getBoundingClientRect()
        if (box.width === 0 || box.height === 0) return []
        return box.width < 44 || box.height < 44
          ? [{ label: target.textContent.trim() || target.getAttribute('aria-label'), width: box.width, height: box.height }]
          : []
      }),
    }
  })
  assert.ok(layout, `${description}: missing screen`)
  assert.equal(layout.overflow, false, `${description}: content overflows`)
  if (touch) assert.deepEqual(layout.small, [], `${description}: small touch controls`)
}

const mockLocalUsage = async (context) => context.route('**/api/ledger/**', (route) => {
  const url = new URL(route.request().url())
  if (url.pathname === '/api/ledger/budgets') return route.fulfill({ json: { data: [] } })
  if (url.pathname !== '/api/ledger/usage') return route.abort()
  const totals = { inputTokens: 10_000, cacheReadTokens: 5000, outputTokens: 5000,
    totalTokens: 20_000, estimatedCost: 0.72, unpricedTokens: 0 }
  return route.fulfill({ json: { data: {
    ...totals, by: url.searchParams.get('by'), period: url.searchParams.get('period'),
    from: '2026-10-01T00:00:00Z', to: '2026-11-01T00:00:00Z', currency: 'USD',
    rows: [{ ...totals, id: ids.team, kind: 'named', count: null,
      name: 'Synthetic long team name for narrow-screen layout' }],
  } } })
})

export const verifyResponsiveBilling = async ({ browser, fixtureContext, sourceFixtures, output, report }) => {
  for (const width of [320, 390, 768, 1280]) {
    for (const locale of ['cs', 'de']) {
      const touch = width < 1024
      const current = await fixtureContext(browser, { width, locale, touch })
      const { page, context } = current
      const billing = await copy(locale, 'billing')
      const budgets = await copy(locale, 'opsBudget')
      await mockLocalUsage(context)
      const check = async (surface) => {
        const description = `${surface} ${locale} ${width}px`
        await assertLayout(page, touch, description)
        await page.screenshot({ animations: 'disabled', path: resolve(output, `${surface}-${locale}-${width}.png`) })
        report.push({ case: description, passed: true })
      }
      await page.goto(`${ADMIN_URL}/admin/billing`)
      await page.getByTestId('remaining-credits').waitFor()
      await check('credits')
      await page.getByRole('button', { name: billing.credits.buyCredits, exact: true }).click()
      await page.getByRole('radio').first().waitFor()
      await check('buy')
      await page.keyboard.press('Escape')
      await page.getByRole('button', {
        name: new RegExp(sourceFixtures[locale]['credits-manager'].automatic_top_up.display_status),
      }).click()
      await page.getByRole('dialog').waitFor()
      await check('auto-top-up')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: billing.credits.viewStatement, exact: true }).click()
      await page.getByTestId('uoa-billing-statement').getByText('Nessie', { exact: true }).waitFor()
      await check('statement')
      // The line's full explanation is visible, not an ellipsized subtitle.
      const detail = page.getByText(sourceFixtures[locale].statement.commercial_lines[0].detail, { exact: true })
      assert.equal(await detail.evaluate((element) => getComputedStyle(element).whiteSpace), 'normal')
      const statement = page.getByTestId('uoa-billing-statement')
      await statement.getByText('Nessie', { exact: true }).click()
      await statement.locator('dl').first().waitFor()
      await check('statement-products')
      for (const tab of ['people', 'providers']) {
        const tabControl = statement.getByRole('tab', { name: billing.details[tab], exact: true })
        if (await tabControl.count()) await tabControl.click()
        else {
          await statement.getByRole('button', { name: billing.details.usageBreakdown, exact: true }).click()
          await page.getByRole('option', { name: billing.details[tab], exact: true }).click()
        }
        const panel = statement.getByRole('tabpanel', { name: billing.details[tab], exact: true })
        await panel.waitFor()
        const person = sourceFixtures[locale].statement.usage.user_totals[0]
        await panel.getByText(tab === 'people' ? person.name ?? person.email : 'Nessie', { exact: true }).click()
        await panel.locator('dl').first().waitFor()
        await check(`statement-${tab}`)
      }
      await page.goto(`${ADMIN_URL}/admin/usage`)
      await page.getByText('Synthetic long team name for narrow-screen layout', { exact: true }).waitFor()
      await check('usage')
      await page.getByRole('button', { name: budgets.form.newTitle, exact: true }).click()
      await page.getByRole('dialog').waitFor()
      assert.doesNotMatch(await page.getByRole('dialog').innerText(), /\b(?:Inherit|Stop automations|Switch to a cheaper model)\b/)
      await check('new-budget')
      await page.keyboard.press('Escape')
      assert.equal(current.state.purchases, 0)
      await context.close()
    }
  }
}

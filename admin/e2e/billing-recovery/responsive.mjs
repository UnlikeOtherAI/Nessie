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

const mockCustomerBudgets = async (context) => {
  await context.route('**/api/ledger/**', (route) => {
    throw new Error(`Customer billing must not read private telemetry: ${route.request().url()}`)
  })
  await context.route('**/api/billing/credit-budgets**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (route.request().method() !== 'GET') return route.abort()
    return route.fulfill({ json: { data: path.endsWith('/held-runs') ? { runs: [] } : {
      schema_version: 1, product: 'nessie', organization_id: ids.org, team_id: ids.team, budgets: [],
    } } })
  })
  // Storage has its own implementation and is outside this evaluation.
  await context.route('**/api/storage/quotas', (route) => route.fulfill({ json: { data: { quotas: [] } } }))
}

export const verifyResponsiveBilling = async ({ browser, fixtureContext, sourceFixtures, output, report }) => {
  for (const width of [320, 390, 768, 1280]) {
    for (const locale of ['cs', 'de']) {
      const touch = width < 1024
      const current = await fixtureContext(browser, { width, locale, touch })
      const { page, context } = current
      const billing = await copy(locale, 'billing')
      await mockCustomerBudgets(context)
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
      await page.getByTestId('uoa-billing-statement').getByText(billing.cycles.usageCharges, { exact: true }).waitFor()
      await check('statement')
      // The line's full explanation is visible, not an ellipsized subtitle.
      const detail = page.getByText(sourceFixtures[locale].statement.commercial_lines[0].detail, { exact: true })
      assert.equal(await detail.evaluate((element) => getComputedStyle(element).whiteSpace), 'normal')
      const statement = page.getByTestId('uoa-billing-statement')
      assert.doesNotMatch(await statement.innerText(), /\b(?:tokens|markup|provider cost|UOA|SSO)\b/i)
      await page.goto(`${ADMIN_URL}/admin/usage`)
      await page.getByText(billing.budgets.empty, { exact: true }).waitFor()
      await check('usage')
      await page.getByLabel(billing.budgets.limitLabel, { exact: true }).fill('2500.125')
      await page.getByRole('button', { name: billing.budgets.save, exact: true }).scrollIntoViewIfNeeded()
      assert.doesNotMatch(await page.locator('.admin-page-body').innerText(), /\b(?:tokens|markup|USD|Inherit|Stop paid work at the cap)\b/)
      await check('new-credit-budget')
      assert.equal(current.state.purchases, 0)
      await context.close()
    }
  }
}

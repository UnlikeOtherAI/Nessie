import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { fixtureContext } from '../billing-recovery/fixture.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

const copy = 'Tyto možnosti platby už nejsou platné. Zkontrolujte aktualizované možnosti a zkuste to znovu.'
const enable = (action) => Object.assign(action, { enabled: true, disabled_reason: null })

export const verifyActionFlows = async ({ browser, before, output, report }) => {
  for (const [device, width] of [['desktop', 1280], ['phone', 390]]) {
    for (const name of ['setup', 'update', 'disable', 'recover', 'addon-subscribe', 'addon-cancel',
      'upgrade-summary', 'upgrade-fixed-seats', 'upgrade-statement', 'portal', 'cancel']) {
      // Before evidence covers only the distinct rendered refusal surfaces.
      const capture = ['setup', 'addon-subscribe', 'upgrade-summary', 'portal'].includes(name)
      if (before && !capture) continue
      const { context, page, state } = await fixtureContext(browser, { width, touch: width < 500, native: true })
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      const automatic = state.credits.automatic_top_up
      const option = automatic.options[0]
      const addon = state.addons.offers[0]
      let source
      let button
      let path
      if (['setup', 'update', 'disable', 'recover'].includes(name)) {
        if (name === 'setup' || name === 'update') {
          option.setup_action.enabled = name === 'setup'
          source = option[`${name === 'setup' ? 'setup' : 'update'}_action`]
          path = `/api/billing/credits/auto-top-up/options/${option.setup_action.request.body.option_id}/${name === 'setup' ? 'setup' : 'select'}`
        } else {
          if (name === 'disable') automatic.disable_action = { ...structuredClone(automatic.recover_action),
            id: 'auto_top_up_disable', kind: 'mutation', label: 'Zastavit automatické dobíjení',
            request: { ...automatic.recover_action.request, path: '/billing/v1/credits/auto-top-up/disable' } }
          source = automatic[`${name}_action`]
          path = `/api/billing/credits/auto-top-up/${name}`
        }
      } else if (name.startsWith('addon-')) {
        source = addon.actions[0]
        if (name === 'addon-cancel') {
          source = { ...source, id: 'cancel', kind: 'confirmation_dialog', label: 'Zrušit doplněk',
            request: { method: 'POST', path: '/billing/v1/recurring-addons/cancellation/preview',
              body: { subscription_id: 'sub-synthetic' } } }
          addon.actions = [source]
        }
        path = name === 'addon-subscribe' ? `/api/billing/recurring-addons/offers/${addon.id}/subscribe`
          : '/api/billing/recurring-addons/subscriptions/sub-synthetic/cancellation/preview'
      } else {
        const id = name.startsWith('upgrade') ? 'upgrade' : name
        source = state.statement.actions.find((action) => action.id === id)
        path = id === 'cancel' ? '/api/billing/cancellation/preview' : `/api/billing/actions/${id}`
      }
      enable(source)
      if (name === 'upgrade-fixed-seats') Object.assign(state.statement.plan.monthly_subscription,
        { charge_basis: 'per_seat', seat_policy: 'fixed', amount_role: 'per_seat_unit' })
      source.request.body.billing_context = `display:${name}`
      const posts = []
      let refusal = true
      await context.route(`**${path}?*`, async (route) => {
        posts.push(route.request().postDataJSON())
        if (refusal) return route.fulfill({ status: name === 'disable' ? 400 : 409,
          json: { error: { code: name === 'disable' ? 'BILLING_CONTEXT_INVALID' : 'BILLING_CONTEXT_REQUIRED',
            message: 'Refresh billing details before trying this action again.' } } })
        if (['update', 'disable'].includes(name)) return route.fulfill({ status: 204 })
        return route.fulfill({ json: { data: { redirect_url: 'https://checkout.stripe.com/c/pay/synthetic-billing-test' } } })
      })
      try {
        await page.goto(`${ADMIN_URL}/admin/billing`, { timeout: 300_000 })
        await page.getByTestId('remaining-credits').waitFor()
        if (['setup', 'update', 'disable', 'recover'].includes(name)) {
          await page.getByRole('button', { name: 'Automatické dobíjení · Vypnuto', exact: false }).click()
          button = page.getByRole('dialog').getByRole('button', { name: source.label, exact: true })
        } else if (['upgrade-statement', 'portal', 'cancel'].includes(name)) {
          await page.getByRole('button', { name: 'Zobrazit výpis', exact: true }).click()
          button = page.getByTestId(`uoa-billing-action-${source.id}`)
        } else button = page.getByRole('button', { name: source.label, exact: true })
        if (name === 'upgrade-fixed-seats') await page.getByRole('spinbutton').fill('12')
        await button.click()
        const error = page.getByText(before ? 'Něco se pokazilo. Zkuste to znovu.' : copy, { exact: true })
        await error.waitFor()
        if (capture) {
          await error.scrollIntoViewIfNeeded()
          await page.screenshot({ path: resolve(output, `${name}-${device}-refused.png`), fullPage: true })
        }
        if (!before) {
          assert.deepEqual(posts, [{ billing_context: `display:${name}`,
            ...(name === 'upgrade-fixed-seats' ? { fixed_seat_quantity: 12 } : {}) }], name)
          await page.waitForTimeout(150)
          assert.equal(posts.length, 1, `${name}: no automatic retry`)
          assert.equal(await page.evaluate(() => localStorage.getItem('nessie.admin.token')), 'synthetic-billing-ux')
          assert.deepEqual(errors, [], name)
          // Hosted and consent mutations can succeed after a deliberate new click.
          if (!['addon-cancel', 'cancel'].includes(name)) {
            refusal = false
            const response = page.waitForResponse((response) => new URL(response.url()).pathname === path)
            await button.click()
            await response
            if (!['update', 'disable'].includes(name)) {
              await page.waitForFunction(() => window.__billingOpened.length > 0)
            }
            assert.equal(posts.length, 2)
          }
        }
        report.push({ device, case: name, status: before ? 'captured' : 'passed' })
      } finally { await context.close() }
    }
  }
}

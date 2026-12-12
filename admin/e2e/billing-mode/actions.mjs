import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { fixtureContext } from '../billing-recovery/fixture.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

const copy = 'Tyto možnosti platby už nejsou platné. Zkontrolujte aktualizované možnosti a zkuste to znovu.'
const enable = (action) => Object.assign(action, { enabled: true, disabled_reason: null })
const activeAutomatic = JSON.parse(await readFile(new URL(
  '../../../packages/billing-statement-protocol/fixtures/billing-credits-v1.example.json', import.meta.url))).automatic_top_up

export const verifyActionFlows = async ({ browser, before, output, report }) => {
  for (const [device, width] of [['desktop', 1280], ['phone', 390]]) {
    for (const name of ['setup', 'update', 'disable', 'recover', 'addon-subscribe', 'addon-cancel',
      'upgrade-summary', 'upgrade-fixed-seats', 'portal', 'cancel']) {
      // Before evidence covers only the distinct rendered refusal surfaces.
      const capture = ['setup', 'addon-subscribe', 'upgrade-summary', 'portal'].includes(name)
      if (before && !capture) continue
      const { context, page, state } = await fixtureContext(browser, { width, touch: width < 500, native: true })
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      const automatic = state.credits.automatic_top_up
      if (['update', 'disable', 'recover'].includes(name)) Object.assign(automatic, structuredClone(activeAutomatic))
      const option = automatic.options[0]
      const addon = state.addons.offers[0]
      let source
      let button
      let path
      if (['setup', 'update', 'disable', 'recover'].includes(name)) {
        if (name === 'setup' || name === 'update') {
          option.setup_action.enabled = name === 'setup'
          source = option[`${name === 'setup' ? 'setup' : 'update'}_action`]
          path = `/api/v1/billing-platform/billing/credits/auto-top-up/options/${option.setup_action.request.body.option_id}/${name === 'setup' ? 'setup' : 'select'}`
        } else {
          source = automatic[`${name}_action`]
          path = `/api/v1/billing-platform/billing/credits/auto-top-up/${name}`
        }
      } else if (name.startsWith('addon-')) {
        source = addon.actions[0]
        if (name === 'addon-cancel') {
          source = { ...source, id: 'cancel', kind: 'confirmation_dialog', label: 'Zrušit doplněk',
            request: { method: 'POST', path: '/billing/v1/recurring-addons/cancellation/preview',
              body: { subscription_id: 'sub-synthetic' } } }
          addon.actions = [source]
        }
        path = name === 'addon-subscribe' ? `/api/v1/billing-platform/billing/recurring-addons/offers/${addon.id}/subscribe`
          : '/api/v1/billing-platform/billing/recurring-addons/subscriptions/sub-synthetic/cancellation/preview'
      } else {
        const id = name.startsWith('upgrade') ? 'upgrade' : name
        source = state.statement.actions.find((action) => action.id === id)
        path = id === 'cancel' ? '/api/v1/billing-platform/billing/cancellation/preview' : `/api/v1/billing-platform/billing/actions/${id}`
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
          await page.getByRole('button', { name: 'Automatické dobíjení', exact: true }).click()
          button = page.getByRole('dialog').getByRole('button', { name: source.label, exact: true })
        } else if (['portal', 'cancel'].includes(name)) {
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
            source.request.body.billing_context = `refreshed:${name}`
            if (['setup', 'update', 'disable', 'recover'].includes(name)) {
              await page.getByRole('button', { name: 'Zkontrolovat aktuální možnosti', exact: true }).click()
            }
            // A fresh display is a new choice; a refused open dialog never
            // substitutes current source context into its original click.
            await page.reload()
            await page.getByTestId('remaining-credits').waitFor()
            if (['setup', 'update', 'disable', 'recover'].includes(name)) {
              await page.getByRole('button', { name: 'Automatické dobíjení', exact: true }).click()
            }
            if (name === 'upgrade-fixed-seats') await page.getByRole('spinbutton').fill('12')
            const response = page.waitForResponse((response) => new URL(response.url()).pathname === path)
            await button.click()
            await response
            if (!['update', 'disable'].includes(name)) {
              await page.waitForFunction(() => window.__billingOpened.length > 0)
            }
            assert.equal(posts.length, 2)
            assert.equal(posts[1].billing_context, `refreshed:${name}`)
          }
        }
        report.push({ device, case: name, status: before ? 'captured' : 'passed' })
      } catch (error) {
        await writeFile(resolve(output, `failure-${device}-${name}.txt`), JSON.stringify({
          url: page.url(), body: await page.locator('body').innerText(), posts, errors,
          billingRequests: state.billingRequests.map((url) => url.pathname),
        }, null, 2))
        await page.screenshot({ path: resolve(output, `failure-${device}-${name}.png`), fullPage: true })
        throw error
      } finally { await context.close() }
    }
  }
}

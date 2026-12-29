import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

export const checkCreateMenu = async context => {
  const withoutTicket = ['Message', 'Channel', 'Project', 'Website', 'Agent']
  for (const [scope, expected] of [
    ['member', ['Message', 'Ticket', 'Channel', 'Project', 'Website', 'Agent']],
    ['guest', ['Message', 'Ticket', 'Channel']],
    ['no-destination', withoutTicket],
    ['read-only', withoutTicket],
    ['archived', withoutTicket],
    ['restricted', ['Message', 'Channel', 'Website']],
  ]) {
    const page = await context.newPage()
    try {
      await page.goto(`${ADMIN_URL}/e2e/create-menu-preview/index.html?scope=${scope}`)
      const trigger = page.getByRole('button', { name: 'Create new', exact: true })
      const menu = page.getByRole('menu', { name: 'Create', exact: true })
      await trigger.click()
      await menu.waitFor()
      const actions = menu.getByRole('button')
      assert.equal(await actions.count(), expected.length, scope)
      for (const [index, name] of expected.entries()) {
        assert.equal(await actions.nth(index).getByText(name, { exact: true }).count(), 1, `${scope} action ${name}`)
      }
      const action = expected.includes('Ticket') ? 'Ticket' : 'Message'
      await menu.getByText(action, { exact: true }).click()
      await menu.waitFor({ state: 'hidden' })
      assert.equal(await page.getByLabel('Last action').textContent(), action)
      await trigger.click()
      await menu.waitFor()
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
      if (scope === 'member') {
        await trigger.click()
        await menu.getByText('Website', { exact: true }).click()
        await page.getByLabel('Route').filter({ hasText: '/knowledge-base?new=website' }).waitFor()
      }
    } finally {
      await page.close()
    }
  }
}

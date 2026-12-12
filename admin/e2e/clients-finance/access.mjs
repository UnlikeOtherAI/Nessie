import assert from 'node:assert/strict'
import { createCommsPage } from '../comms/page.mjs'
import { createClientsFinanceFixture } from './fixtures.mjs'

/** The production router, denial doorway and editor with an explicit team-permission transport. */
export async function accessJourney(browser, adminUrl) {
  const userId = '148fe598-c0dd-4caa-85d9-57fa5f816e5a'
  for (const canDelegate of [false, true]) {
    const fixture = createClientsFinanceFixture()
    fixture.setRole(canDelegate ? 'admin' : 'member')
    const { page, context } = await createCommsPage(browser, fixture, canDelegate ? 1280 : 390, 900)
    let role = null
    const changes = []
    try {
      await page.route('**/api/v1/finance/access', async route => {
        const request = route.request()
        if (request.method() === 'PUT') {
          assert.ok(canDelegate)
          const body = request.postDataJSON()
          assert.deepEqual(body, { teamId: fixture.binding.teamId, userId, previous: role, role: body.role })
          role = body.role
          changes.push(role)
        }
        await route.fulfill({ json: { data: { teamId: fixture.binding.teamId,
          roles: canDelegate ? ['reader', 'bookkeeper'] : [],
          members: canDelegate ? [{ userId, displayName: 'River Finch', role }] : [] } } })
      })
      await page.goto(adminUrl + '/finance/live/cash/accounts')
      await page.getByRole('button', { name: 'Finance access', exact: true }).click()
      await page.waitForURL('**/admin/finance?section=access')
      const panel = page.getByRole('tabpanel')
      await panel.getByText(/Ask a team administrator/).waitFor()
      if (canDelegate) {
        const person = panel.getByRole('combobox').first()
        await person.selectOption(userId)
        for (const choice of ['reader', 'bookkeeper', '']) {
          await panel.getByRole('combobox').nth(1).selectOption(choice)
          await panel.getByRole('button', { name: 'Save role' }).click()
          await panel.getByText('Role saved.', { exact: true }).waitFor()
          await panel.getByRole('combobox').nth(1).waitFor()
        }
        assert.deepEqual(changes, ['reader', 'bookkeeper', null])
      } else {
        await page.waitForFunction(() => !document.querySelector('[role=tabpanel] [role=status]'))
        assert.equal(await panel.getByRole('combobox').count(), 0)
      }
    } finally { await context.close() }
  }
}

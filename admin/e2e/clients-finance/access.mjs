import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createCommsPage } from '../comms/page.mjs'
import { createClientsFinanceFixture } from './fixtures.mjs'

/** The production router, denial doorway and editor with an explicit team-permission transport. */
export async function accessJourney(browser, adminUrl) {
  const { access } = JSON.parse(await readFile(new URL('../../src/i18n/locales/en-GB/finance.json', import.meta.url), 'utf8'))
  const userId = '148fe598-c0dd-4caa-85d9-57fa5f816e5a'
  for (const canDelegate of [false, true]) {
    const fixture = createClientsFinanceFixture()
    fixture.setRole(canDelegate ? 'admin' : 'member')
    const { page, context } = await createCommsPage(browser, fixture, canDelegate ? 1280 : 390, 900)
    let role = null
    const changes = []
    const errors = []
    const responses = []
    page.on('pageerror', error => errors.push(error.name + ': ' + error.message))
    page.on('response', response => {
      const { pathname, searchParams } = new URL(response.url())
      if (pathname.startsWith('/api/v1/finance/'))
        responses.push([response.request().method(), pathname, searchParams.get('area'), response.status()])
    })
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
      assert.ok(responses.some(([method, path, area, status]) =>
        method === 'GET' && path === '/api/v1/finance/cash' && area === 'accounts' && status === 403),
      'The account denial must lead to Finance access')
      await page.waitForURL('**/admin/finance?section=access')
      const panel = page.getByRole('tabpanel')
      await panel.getByText(access.about, { exact: true }).waitFor()
      if (canDelegate) {
        const person = panel.getByRole('combobox', { name: access.person, exact: true })
        const cashRole = panel.getByRole('combobox', { name: access.role, exact: true })
        await person.selectOption(userId)
        await cashRole.waitFor()
        assert.equal(await panel.getByRole('combobox').count(), 2)
        for (const choice of ['reader', 'bookkeeper', '']) {
          await cashRole.selectOption(choice)
          await panel.getByRole('button', { name: access.save, exact: true }).click()
          await panel.getByText(access.saved, { exact: true }).waitFor()
          await cashRole.waitFor()
          assert.equal(await cashRole.inputValue(), choice)
        }
        assert.deepEqual(changes, ['reader', 'bookkeeper', null])
      } else {
        await page.waitForFunction(() => !document.querySelector('[role=tabpanel] [role=status]'))
        assert.equal(await panel.getByRole('combobox').count(), 0)
      }
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.unhandled, [], 'Every access read must have an explicit fixture contract')
    } catch (cause) {
      const gates = await page.locator('[data-testid^="finance-terms-"]').evaluateAll(nodes =>
        nodes.map(node => node.dataset.testid)).catch(() => [])
      const state = { viewer: canDelegate ? 'admin' : 'member', width: page.viewportSize()?.width,
        path: new URL(page.url()).pathname, gates, responses, errors, unhandled: fixture.unhandled }
      throw new Error('Finance access journey failed ' + JSON.stringify(state), { cause })
    } finally { await context.close() }
  }
}

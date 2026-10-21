import assert from 'node:assert/strict'
import { expectEventually, fixtureState } from './harness.mjs'
import { assertAdvertisedCoverage } from '../../../packages/site-agent-browser/e2e/capabilities/assert-advertised-coverage.mjs'

const AGENT_ID = '71000000-0000-4000-8000-000000000005'

const routerLocation = (page) => page.evaluate(() => {
  const { pathname, search } = window.__agentSetupRouter.state.location
  return `${pathname}${search}`
})

const inspectWebMcp = async (page, label) => {
  const result = await page.evaluate(() => window.__agentSetupWebMcp.inspect())
  assert.equal(result.status, 'observed', `${label} is inspectable through fixture page tools`)
  await assertAdvertisedCoverage(page, result, label,
    () => page.evaluate(() => window.__agentSetupWebMcp.coverageInventory()))
  return result.value
}

const clickObserved = async (page, name, label) => {
  const result = await page.evaluate(() => window.__agentSetupWebMcp.inspect())
  assert.equal(result.status, 'observed', `${label} is inspectable through fixture page tools`)
  await assertAdvertisedCoverage(page, result, label,
    () => page.evaluate(() => window.__agentSetupWebMcp.coverageInventory()))
  const snapshot = result.value
  const control = snapshot.controls.find((item) => item.name === name && item.operations?.includes('click'))
  assert.ok(control, `${label} exposes the ${name} click ref`)
  const action = await page.evaluate((ref) => window.__agentSetupWebMcp.execute('page_click', { ref }), control.ref)
  assert.equal(action.status, 'dispatched', `${label} page_click ${name}`)
}

export const listCases = async ({ open, close, shoot, viewport }) => {
  const page = await open('scenario=list')
  const radio = (name) => page.getByRole('radio', { exact: true, name })
  const row = (name) => page.getByRole('row').filter({ hasText: name })
  await row('Shared Helper').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Message', exact: true }).count(), 0)
  assert.equal(await page.getByRole('table').count(), 1, 'one list, no appended built-in section')
  assert.equal((await fixtureState(page)).listReads.some((path) => path.includes('listTab=built-in')), false)
  await shoot(page, 'agents-shared')

  for (const [tab, name, scope] of [
    ['Shared', 'Shared Helper', 'shared'], ['Mine', 'My Helper', 'mine'], ['Built-in', 'Built-in Helper', 'built-in'],
  ]) {
    await radio(tab).click()
    await row(name).waitFor()
    assert.equal(await radio(tab).getAttribute('aria-checked'), 'true')
    assert.equal(new URL(`http://fixture${await routerLocation(page)}`).searchParams.get('scope') ?? 'shared', scope)
    if (scope !== 'shared') assert.equal(await row('Shared Helper').count(), 0)
    await shoot(page, `agents-${scope}`)
    await row(name).click()
    await expectEventually(() => routerLocation(page), `/admin/agents/${AGENT_ID}?tab=settings`, 'row opens settings')
    await page.locator('[data-testid="agent-tab-settings"]').waitFor()
    await page.evaluate(() => window.__agentSetupRouter.navigate(-1))
    await row(name).waitFor()
    assert.equal(await radio(tab).getAttribute('aria-checked'), 'true', 'Back restores selected list')
  }

  await page.evaluate(() => window.__agentSetupRouter.navigate(
    '/admin/agents?scope=shared&cursor=shared-page-2&page=1&direction=forward',
  ))
  await row('Shared Helper').waitFor()
  await radio('Built-in').click()
  await row('Built-in Helper').waitFor()
  const changedScope = new URL(`http://fixture${await routerLocation(page)}`)
  for (const key of ['cursor', 'page', 'direction']) {
    assert.equal(changedScope.searchParams.has(key), false, `${key} belongs to the previous tab`)
  }

  // The shared header places secondary links beside New agent on wide screens;
  // on phones its More menu preserves both destinations without clipping.
  for (const [name, path, heading] of [
    ['Agent Store', '/admin/agent-store', 'Agent Store'],
    ['Automations', '/admin/automations', 'Automations'],
    ['Site agents', '/admin/site-agents', 'Site agents'],
  ]) {
    if (name === 'Site agents') {
      const direct = page.getByRole('link', { name, exact: true })
      if (viewport.width < 1280 || await direct.count() === 0 || !await direct.first().isVisible()) {
        await inspectWebMcp(page, 'Agents list before opening More page actions')
        await clickObserved(page, 'More page actions', 'Agents list before opening More page actions')
        await page.getByRole('menuitem', { name, exact: true }).waitFor()
        await inspectWebMcp(page, 'Agents list with More page actions open')
        await clickObserved(page, name, 'Agents list with More page actions open')
      } else {
        await inspectWebMcp(page, 'Agents list with desktop header actions')
        await clickObserved(page, name, 'Agents list with desktop header actions')
      }
      await expectEventually(() => routerLocation(page), path, `${name} WebMCP doorway`)
      await page.getByRole('heading', { name: heading, exact: true }).waitFor()
      await inspectWebMcp(page, 'Site agents destination')
      await page.getByRole('button', { name: 'Add site agent', exact: true }).waitFor()
      await shoot(page, 'site-agents-doorway')
      await page.evaluate(() => window.__agentSetupRouter.navigate(-1))
      await row('Built-in Helper').waitFor()
      continue
    }
    const link = page.getByRole('link', { name, exact: true })
    if (await link.count() === 0 || !await link.first().isVisible()) {
      await page.getByRole('button', { name: 'More page actions', exact: true }).click()
      await page.getByRole('menuitem', { name, exact: true }).click()
    } else {
      if (viewport.width >= 1280) {
        const parent = page.locator('header .page-header-row')
        assert.equal(await parent.getByRole('button', { name: 'New agent', exact: true }).isVisible(), true)
      }
      await link.first().click()
    }
    await expectEventually(() => routerLocation(page), path, `${name} header doorway`)
    await page.getByRole('heading', { name: heading, exact: true }).waitFor()
    await page.evaluate(() => window.__agentSetupRouter.navigate(-1))
    await row('Built-in Helper').waitFor()
  }
  await close(page)

  const empty = await open('scenario=list&scope=built-in&empty=built-in')
  await expectEventually(() => fixtureState(empty).then((state) => state.listReads.length > 0), true, 'empty built-in read')
  assert.equal(await empty.getByRole('radio', { name: 'Built-in', exact: true }).getAttribute('aria-checked'), 'true')
  assert.equal(await empty.getByRole('row').filter({ hasText: 'Helper' }).count(), 0)
  await shoot(empty, 'agents-built-in-empty')
  await close(empty)
}

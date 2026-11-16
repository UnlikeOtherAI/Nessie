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
    await expectEventually(() => routerLocation(page), `/admin/agents/${AGENT_ID}`, 'row opens the agent on About')
    await page.locator('[data-testid="agent-tab-about"]').waitFor()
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

  // The header keeps one action, Hire an agent; the Agents homes are the tab strip
  // beneath it (Agents · Site agents · Agents for hire), which turns into one dropdown
  // where three labels do not fit. Automations lives under Admin → Workflows now.
  if (viewport.width >= 1280) {
    const parent = page.locator('header .page-header-row')
    assert.equal(await parent.getByRole('button', { name: 'Hire an agent', exact: true }).isVisible(), true)
  }
  assert.equal(await page.getByRole('button', { name: 'More page actions', exact: true }).count(), 0,
    'nothing is folded behind the header')
  const homes = page.getByTestId('agents-home-tabs')
  const openHome = async (name) => {
    const tab = homes.getByRole('tab', { name, exact: true })
    if (await tab.count() > 0 && await tab.first().isVisible()) {
      await tab.first().click()
      return
    }
    await homes.getByRole('button').first().click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  for (const [name, path] of [['Agents for hire', '/admin/agent-store'], ['Site agents', '/admin/site-agents']]) {
    if (name === 'Site agents') {
      // The Site agents tab is reachable through page tools too, as a person reaches it.
      const strip = homes.getByRole('tab', { name, exact: true })
      if (await strip.count() > 0 && await strip.first().isVisible()) {
        await inspectWebMcp(page, 'Agents home tabs')
        await clickObserved(page, name, 'Agents home tabs')
      } else {
        await inspectWebMcp(page, 'Agents home tabs as one dropdown')
        await openHome(name)
      }
      await expectEventually(() => routerLocation(page), path, `${name} home tab`)
      // Site agents is one of the Agents homes: the shared Agents heading, its own tab selected.
      await page.getByRole('heading', { name: 'Agents', exact: true }).waitFor()
      const selected = homes.getByRole('tab', { name, exact: true })
      if (await selected.count() > 0 && await selected.first().isVisible()) {
        assert.equal(await selected.first().getAttribute('aria-selected'), 'true')
      } else {
        assert.equal((await homes.getByRole('button').first().innerText()).trim(), name)
      }
      await inspectWebMcp(page, 'Site agents destination')
      await page.getByRole('button', { name: 'Add site agent', exact: true }).first().waitFor()
      await shoot(page, 'site-agents-doorway')
    } else {
      await openHome(name)
      await expectEventually(() => routerLocation(page), path, `${name} home tab`)
    }
    // A tab replaces the entry it leaves, so the list is reopened by its address, not by Back.
    await page.evaluate(() => window.__agentSetupRouter.navigate('/admin/agents?scope=built-in'))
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

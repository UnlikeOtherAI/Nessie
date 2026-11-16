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
  const row = (name) => page.getByRole('row').filter({ hasText: name })
  const search = page.getByTestId('agents-search-input')
  await row('Shared Helper').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Message', exact: true }).count(), 0)
  assert.equal(await page.getByRole('table').count(), 1, 'one list')
  assert.equal(await page.getByRole('radio').count(), 0, 'no tabs to look behind')
  await page.getByTestId('agents-list-note').waitFor()
  const reads = (await fixtureState(page)).listReads
  assert.ok(reads.length > 0 && reads.every((path) => path.includes('listTab=all')), 'the one list asks for all')
  assert.ok(reads.every((path) => !path.includes('q=')), 'an empty search box sends no q')
  // Every agent the reader can see is on it, each with who it works for.
  for (const [name, pill] of [['Built-in Helper', 'Whole team'], ['My Helper', 'Just me'], ['Shared Helper', 'Whole team']]) {
    await row(name).getByText(pill, { exact: true }).waitFor()
  }
  assert.equal(await page.getByText('Built-in', { exact: true }).count(), 0, 'no built-in category')
  await shoot(page, 'agents-list')

  // The search box narrows on the server, and Clear brings the list back.
  await search.fill('  note  ')
  await expectEventually(() => fixtureState(page).then((state) => state.listReads.at(-1)?.includes('q=note') ?? false),
    true, 'the trimmed search reaches the server')
  await expectEventually(() => row('Shared Helper').count(), 0, 'the search narrows the rows')
  await row('My Helper').waitFor()
  await shoot(page, 'agents-search')
  await search.fill('nobody here')
  await page.getByText('No agent matches “nobody here”.', { exact: true }).waitFor()
  await shoot(page, 'agents-search-empty')
  await page.getByTestId('agents-search-clear').click()
  await row('Shared Helper').waitFor()
  assert.equal(await search.inputValue(), '')

  await row('Shared Helper').click()
  await expectEventually(() => routerLocation(page), `/admin/agents/${AGENT_ID}`, 'row opens the agent on About')
  await page.locator('[data-testid="agent-tab-about"]').waitFor()
  await page.evaluate(() => window.__agentSetupRouter.navigate(-1))
  await row('Shared Helper').waitFor()

  // The shared header places secondary links beside Hire an agent on wide screens;
  // on phones its More menu preserves both destinations without clipping.
  for (const [name, path, heading] of [
    ['Agents for hire', '/admin/agent-store', 'Agents for hire'],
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
      await page.getByRole('button', { name: 'Add site agent', exact: true }).first().waitFor()
      await shoot(page, 'site-agents-doorway')
      await page.evaluate(() => window.__agentSetupRouter.navigate(-1))
      await row('Shared Helper').waitFor()
      continue
    }
    const link = page.getByRole('link', { name, exact: true })
    if (await link.count() === 0 || !await link.first().isVisible()) {
      await page.getByRole('button', { name: 'More page actions', exact: true }).click()
      await page.getByRole('menuitem', { name, exact: true }).click()
    } else {
      if (viewport.width >= 1280) {
        const parent = page.locator('header .page-header-row')
        assert.equal(await parent.getByRole('button', { name: 'Hire an agent', exact: true }).isVisible(), true)
      }
      await link.first().click()
    }
    await expectEventually(() => routerLocation(page), path, `${name} header doorway`)
    await page.evaluate(() => window.__agentSetupRouter.navigate(-1))
    await row('Shared Helper').waitFor()
  }
  await close(page)

  const empty = await open('scenario=list&empty=all')
  await expectEventually(() => fixtureState(empty).then((state) => state.listReads.length > 0), true, 'empty list read')
  await empty.getByText('No agents yet. Hire one to get started.', { exact: true }).waitFor()
  assert.equal(await empty.getByRole('row').filter({ hasText: 'Helper' }).count(), 0)
  await shoot(empty, 'agents-empty')
  await close(empty)
}

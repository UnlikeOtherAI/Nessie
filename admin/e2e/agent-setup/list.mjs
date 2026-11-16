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

export const listCases = async ({ open, close, shoot }) => {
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

  // Site agents and Agents for hire are the home's other tabs, beside Agents.
  const selectHome = async (name) => {
    const tabs = page.getByTestId('agents-home-tabs')
    const tab = tabs.getByRole('tab', { exact: true, name })
    if (await tab.isVisible()) await tab.click()
    else {
      await tabs.getByRole('button').click()
      await page.getByRole('option', { exact: true, name }).click()
    }
  }
  await selectHome('Site agents')
  await expectEventually(() => routerLocation(page), '/admin/site-agents', 'Site agents tab')
  await page.getByRole('button', { name: 'Add site agent', exact: true }).first().waitFor()
  await inspectWebMcp(page, 'Site agents destination')
  await shoot(page, 'site-agents-doorway')
  await selectHome('Agents')
  await row('Shared Helper').waitFor()
  await selectHome('Agents for hire')
  await expectEventually(() => routerLocation(page), '/admin/agent-store', 'Agents for hire tab')
  await close(page)

  const empty = await open('scenario=list&empty=all')
  await expectEventually(() => fixtureState(empty).then((state) => state.listReads.length > 0), true, 'empty list read')
  await empty.getByText('No agents yet. Hire one to get started.', { exact: true }).waitFor()
  assert.equal(await empty.getByRole('row').filter({ hasText: 'Helper' }).count(), 0)
  await shoot(empty, 'agents-empty')
  await close(empty)
}

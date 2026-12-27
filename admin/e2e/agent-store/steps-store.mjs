import assert from 'node:assert/strict'

import { address, calls, chooseSegment, openAt, openTab, shoot } from './helpers.mjs'

const reads = (page) => page.evaluate(() => window.__agentStore.storeReads)
const recoverList = async (page, error, restored) => {
  await error.waitFor()
  const before = await reads(page)
  await error.getByRole('button', { name: 'Retry', exact: true }).click()
  await restored.waitFor()
  assert.equal(await error.count(), 0)
  assert.deepEqual(await reads(page), [...before, before.at(-1)], 'retry the same filtered read once')
  assert.deepEqual(await calls(page), [])
}

const recoverySteps = async (context) => {
  const path = '/admin/agent-store'
  const retry = (page) => page.getByTestId('agent-store-load-error')
  const team = await openAt(context, path + '?audience=team', { failRead: 'browse' })
  await team.getByTestId('recruit-hire-sales-director').waitFor()
  await recoverList(team, retry(team), team.getByTestId('agent-listing-card-returns-helper'))
  assert.equal(await team.getByTestId('agent-listing-card-refund-desk').count(), 0)
  await openTab(team, 'Agent Store views', ['Browse', 'Yours'], 'Yours')
  await team.getByTestId('agent-store-mine-row-refund-desk').waitFor()
  await openTab(team, 'Agent Store views', ['Browse', 'Yours'], 'Browse')
  // Changing views resets the audience. The new read can fail independently.
  await recoverList(team, retry(team), team.getByTestId('agent-listing-card-refund-desk'))
  await team.close()

  for (const failRead of ['category', 'search']) {
    const page = await openAt(context, path + '?audience=global', { failRead })
    const category = page.getByTestId('agent-store-category-select')
    const query = page.getByTestId('agent-store-search-input')
    await page.getByTestId('agent-store-shelf-support').waitFor()
    await category.selectOption('support')
    if (failRead === 'search') {
      await page.getByTestId('agent-store-shelf-engineering').waitFor({ state: 'detached' })
      await query.fill('refund')
    }
    await retry(page).waitFor()
    assert.equal(await category.inputValue(), 'support')
    assert.equal(await page.getByTestId('agent-store-empty').count(), 0)
    await recoverList(page, retry(page), page.getByTestId('agent-listing-card-refund-desk'))
    assert.equal(await category.inputValue(), 'support')
    assert.match(await address(page), /audience=global/)
    if (failRead === 'search') {
      assert.equal(await query.inputValue(), 'refund')
      await page.getByText('1 agent matches “refund”').waitFor()
    }
    await page.close()
  }

  const mine = await openAt(context, path + '?view=yours', { failRead: 'mine' })
  await recoverList(mine, mine.getByTestId('agent-store-mine-error'),
    mine.getByTestId('agent-store-mine-row-refund-desk'))
  await mine.close()

  const picker = await openAt(context, path + '?view=yours', { failRead: 'picker' })
  await picker.getByTestId('agent-store-mine-row-refund-desk').waitFor()
  await picker.getByRole('button', { name: 'Publish your agent' }).first().click()
  const dialog = picker.getByTestId('publish-agent-picker')
  await recoverList(picker, dialog.getByRole('alert'), dialog.getByText('Shipping Tracker'))
  await picker.close()
}

/**
 * The store: its shelves, what a card says, the audience strip and search
 * narrowing on the server, every empty state with its way out, and a failed
 * read as an alert rather than as "nothing published".
 */
export const storeSteps = async (context, viewport) => {
  const desktop = viewport.name === 'desktop'
  const page = await openAt(context, '/admin/agent-store')
  await page.getByTestId('agent-store-shelf-support').waitFor()

  // Shelves in the taxonomy's order, each with the server's count.
  const shelves = await page.locator('[data-testid^="agent-store-shelf-"]:not([data-testid*="toggle"])')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')))
  assert.deepEqual(shelves, [
    'agent-store-shelf-sales',
    'agent-store-shelf-support',
    'agent-store-shelf-engineering',
    'agent-store-shelf-writing',
  ])
  await page.getByTestId('agent-store-shelf-engineering').getByRole('heading', { name: /Engineering\s*\(14\)/ }).waitFor()

  // A card: what it knows from true counts, its trust mark, its state and its one action.
  const refund = page.getByTestId('agent-listing-card-refund-desk')
  await refund.getByRole('link', { name: 'Refund Desk' }).waitFor()
  if (desktop) {
    assert.equal(
      await refund.getByTestId('agent-listing-card-knows').innerText(),
      '3 procedures · 1 example · 2 lessons · 3 documents',
    )
    assert.equal(
      await page.getByTestId('agent-listing-card-release-notes-writer').getByTestId('agent-listing-card-knows').innerText(),
      'Instructions only',
    )
  }
  assert.equal(await refund.getByTestId('agent-listing-card-state').innerText(), 'Added by 37 teams')
  assert.equal(await refund.getByTestId('agent-listing-card-action').innerText(), 'Add')
  await refund.getByTestId('listing-trust-reviewed').waitFor()
  // A narrow shelf shows two rows of one column, so the third card waits behind "Show all".
  if (!desktop) await page.getByTestId('agent-store-shelf-toggle-support').click()
  const returns = page.getByTestId('agent-listing-card-returns-helper')
  assert.equal(await returns.getByTestId('agent-listing-card-state').innerText(), 'In this team')
  assert.equal(await returns.getByTestId('agent-listing-card-action').innerText(), 'Open')
  await returns.getByTestId('listing-trust-team').waitFor()
  await page.getByTestId('agent-listing-card-ticket-triage').getByTestId('listing-trust-organization').waitFor()
  // A trust mark says what stands behind the listing, on demand.
  await refund.getByTestId('listing-trust-reviewed').hover()
  await refund.getByText('Not a guarantee — read its instructions.', { exact: false }).waitFor()
  // The hint opens onto the tile: at the right edge of a narrow screen it must not run off it.
  const hint = await refund.getByRole('tooltip').boundingBox()
  assert.ok(hint && hint.x >= 0 && hint.x + hint.width <= viewport.width, 'the trust hint is on the screen')
  await shoot(page, viewport, 'store-shelves')

  // "Show all" opens the shelf in place.
  const engineering = page.getByTestId('agent-store-shelf-engineering')
  await page.getByTestId('agent-store-shelf-toggle-engineering').click()
  await engineering.getByRole('link', { name: 'Build Helper 14' }).waitFor()
  assert.equal(await page.getByTestId('agent-store-shelf-toggle-engineering').innerText(), 'Show less')

  // The audience strip narrows on the server, and its counts are the server's.
  const audience = page.getByTestId('agent-store-audience')
  await chooseSegment(page, audience, /Team/)
  // The narrowed answer replaces the cards it was asked over, so wait for one to leave.
  await page.getByTestId('agent-listing-card-refund-desk').waitFor({ state: 'detached' })
  await page.getByTestId('agent-listing-card-returns-helper').waitFor()
  assert.match(await address(page), /audience=team/)
  await shoot(page, viewport, 'store-team')
  await chooseSegment(page, audience, /^All/)
  await page.getByTestId('agent-listing-card-refund-desk').waitFor()

  // Search: one ranked grid, narrated from the request the cards answer.
  await page.getByTestId('agent-store-search-input').fill('refund')
  await page.getByTestId('agent-store-search-results').waitFor()
  await page.getByText('1 agent matches “refund”').waitFor()
  await page.getByTestId('agent-store-search-results').locator('mark', { hasText: 'Refund' }).first().waitFor()
  await shoot(page, viewport, 'store-search')

  // No match: the sentence names the query and the button clears it.
  await page.getByTestId('agent-store-search-input').fill('zzzz')
  await page.getByText('No agents match “zzzz”.').waitFor()
  await page.getByTestId('agent-store-empty-reset').click()
  await page.getByTestId('agent-store-shelf-support').waitFor()

  // A category narrows to that shelf alone, open.
  await page.getByTestId('agent-store-category-select').selectOption('engineering')
  await page.getByRole('link', { name: 'Build Helper 14' }).waitFor()
  assert.equal(await page.getByTestId('agent-store-shelf-support').count(), 0)
  await page.close()

  // Nothing published at all: the one way forward is to publish.
  const empty = await openAt(context, '/admin/agent-store', { store: 'empty' })
  await empty.getByText('Nothing has been published here yet.').waitFor()
  await empty.getByTestId('agent-store-empty-publish').waitFor()
  await shoot(empty, viewport, 'store-empty')
  await empty.close()

  // A failed read is an alert, never an empty store.
  const failed = await openAt(context, '/admin/agent-store', { store: 'error' })
  await failed.getByTestId('agent-store-load-error').waitFor()
  assert.equal(await failed.getByTestId('agent-store-empty').count(), 0)
  await failed.getByTestId('agent-store-load-error').getByRole('button', { name: 'Retry' }).click()
  await failed.waitForFunction(() => window.__agentStore.storeReads.length === 2)
  await failed.getByTestId('agent-store-load-error').getByRole('button', { name: 'Retry' }).waitFor()
  assert.equal(await failed.getByTestId('agent-store-empty').count(), 0)
  await failed.close()
  await recoverySteps(context)

  // Yours: each listing in its state, with the action that state calls for.
  const yours = await openAt(context, '/admin/agent-store?view=yours')
  await yours.getByTestId('agent-store-mine-row-refund-desk').waitFor()
  const stateOf = async (slug) => yours.getByTestId(`agent-store-mine-row-${slug}`).getAttribute('data-state')
  assert.equal(await stateOf('refund-desk'), 'listed_global')
  assert.equal(await stateOf('ticket-triage'), 'attention')
  assert.equal(await stateOf('order-lookup'), 'ready')
  assert.equal(await stateOf('lead-qualifier'), 'in_review')
  assert.equal(await stateOf('proposal-writer'), 'changes_requested')
  assert.equal(await stateOf('invoice-chaser'), 'preparing')
  assert.equal(await stateOf('contract-reader'), 'failed')
  assert.equal(await stateOf('meeting-notes'), 'withdrawn')
  assert.equal(await stateOf('price-watcher'), 'removed')
  await yours.getByText('Needs your attention — 3 to fix · 2 to decide').waitFor()
  const actionOf = async (slug) =>
    yours.getByTestId(`agent-store-mine-row-${slug}`).getByTestId('agent-store-mine-action').innerText()
  assert.equal(await actionOf('ticket-triage'), 'Continue')
  assert.equal(await actionOf('refund-desk'), 'Open')
  assert.equal(await actionOf('lead-qualifier'), 'Open')
  await shoot(yours, viewport, 'store-yours')

  // "Publish your agent" opens the picker; an agent that cannot be published says why.
  await yours.getByRole('button', { name: 'Publish your agent' }).first().click()
  const picker = yours.getByTestId('publish-agent-picker')
  await picker.getByText('Shipping Tracker').waitFor()
  await picker.getByText('An agent that runs on a model on your own computer cannot be published.').waitFor()
  // A built-in agent is nobody's to publish, so the picker does not offer it at all.
  assert.equal(await picker.getByText('Personal Assistant').count(), 0, 'a built-in agent is not offered')
  await shoot(yours, viewport, 'store-picker')
  await picker.getByText('Shipping Tracker').click()
  const publishAt = '/admin/agents/d0000000-0000-4000-8000-000000000011/publish'
  await yours.waitForFunction((at) => window.__agentStoreRouter.state.location.pathname === at, publishAt)
  await yours.getByTestId('agent-publish-page').waitFor()
  await yours.close()
}

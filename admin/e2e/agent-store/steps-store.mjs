import assert from 'node:assert/strict'

import { address, chooseSegment, leftTo, openAt, shoot } from './helpers.mjs'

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
  assert.equal(await refund.getByTestId('agent-listing-card-state').innerText(), 'Hired by 37 teams')
  assert.equal(await refund.getByTestId('agent-listing-card-action').innerText(), 'Hire me')
  await refund.getByTestId('listing-trust-reviewed').waitFor()
  // A narrow shelf shows two rows of one column, so the third card waits behind "Show all".
  if (!desktop) await page.getByTestId('agent-store-shelf-toggle-support').click()
  const returns = page.getByTestId('agent-listing-card-returns-helper')
  assert.equal(await returns.getByTestId('agent-listing-card-state').innerText(), 'Works here')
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

  // Under the shelves, a job none of them fits goes to the Head of HR, who is
  // briefed in Hire an agent and sends the person back to this store view.
  const askHr = page.getByTestId('agent-store-ask-hr')
  await askHr.getByText('Nobody here fits? Tell the Head of HR what you need.').waitFor()
  await askHr.getByRole('button', { name: 'Talk to the Head of HR' }).click()
  await page.getByTestId('left-to').waitFor()
  assert.equal(await leftTo(page), '/admin/agents/new?mode=create')
  assert.equal(await page.getByTestId('left-to').getAttribute('data-return-to'), '/admin/agent-store')
  await page.evaluate(() => window.__agentStoreRouter.navigate(-1))
  await page.getByTestId('agent-store-shelf-support').waitFor()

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
  assert.equal(await page.getByTestId('agent-store-search-load-more').count(), 0, 'every match is on the page')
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

  // More matches than a page: the shelf's own Load more brings the next page from the server.
  const paged = await openAt(context, '/admin/agent-store', { searchPage: '4' })
  await paged.getByTestId('agent-store-search-input').fill('helper')
  await paged.getByTestId('agent-store-search-results').waitFor()
  // One "open" control per card; a card's other parts carry test ids of their own.
  const cards = paged.getByTestId('agent-store-search-shelf').getByTestId('agent-listing-card-open')
  await paged.getByTestId('agent-store-search-load-more').waitFor()
  assert.equal(await cards.count(), 4, 'the first page of matches')
  assert.match(await paged.getByTestId('agent-store-search-load-more').innerText(), /^Load more \(\d+ left\)$/)
  assert.equal(await paged.getByTestId('agent-store-search-capped').count(), 0, 'no "Showing the first" line')
  await shoot(paged, viewport, 'store-search-load-more')
  await paged.getByTestId('agent-store-search-load-more').click()
  await paged.waitForFunction(() => document.querySelectorAll(
    '[data-testid="agent-store-search-shelf"] [data-testid="agent-listing-card-open"]').length > 4)
  await paged.close()

  // Nothing published at all: the one way forward is to publish.
  const empty = await openAt(context, '/admin/agent-store', { store: 'empty' })
  await empty.getByText('Nothing has been published here yet.').waitFor()
  await empty.getByTestId('agent-store-empty-publish').waitFor()
  await empty.getByTestId('agent-store-empty').getByTestId('agent-store-ask-hr-action').waitFor()
  await shoot(empty, viewport, 'store-empty')
  await empty.close()

  // A failed read is an alert, never an empty store.
  const failed = await openAt(context, '/admin/agent-store', { store: 'error' })
  await failed.getByTestId('agent-store-load-error').waitFor()
  assert.equal(await failed.getByTestId('agent-store-empty').count(), 0)
  await failed.close()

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
  // Everything fits on one page, so the standard footer stays away, as on the Agents list.
  assert.equal(await yours.getByRole('button', { name: 'Next page' }).count(), 0)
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

  // Yours a page at a time: Next reads the following rows from the server.
  const pagedYours = await openAt(context, '/admin/agent-store?view=yours', { minePage: '3' })
  await pagedYours.getByTestId('agent-store-mine-row-refund-desk').waitFor()
  assert.equal(await pagedYours.locator('[data-testid^="agent-store-mine-row-"]').count(), 3)
  await shoot(pagedYours, viewport, 'store-yours-footer')
  await pagedYours.getByRole('button', { name: 'Next page' }).click()
  await pagedYours.getByTestId('agent-store-mine-row-refund-desk').waitFor({ state: 'detached' })
  assert.equal(await pagedYours.locator('[data-testid^="agent-store-mine-row-"]').count(), 3)

  // The picker searches in the database: typing asks the server again.
  await pagedYours.getByRole('button', { name: 'Publish your agent' }).first().click()
  const searching = pagedYours.getByTestId('publish-agent-picker')
  await searching.getByText('Shipping Tracker').waitFor()
  await searching.getByRole('textbox').fill('zzzz')
  await searching.getByText('Shipping Tracker').waitFor({ state: 'detached' })
  await pagedYours.close()
}

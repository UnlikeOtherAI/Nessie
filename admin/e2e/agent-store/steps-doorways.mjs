import assert from 'node:assert/strict'

import { calls, openAt, shoot } from './helpers.mjs'

/**
 * An agent's own page: where an added agent came from and what is still to set
 * up — each line a doorway — and where a published agent stands. The section
 * is drawn alone; the page around it is not the store's to test.
 */

const AT = '/fixture/agent-section'
const AGENT = 'd0000000-0000-4000-8000-000000000099'

export const doorwaySteps = async (context, viewport) => {
  const page = await openAt(context, AT, { origin: 'pending' })
  const origin = page.getByTestId('agent-store-origin')
  await origin.waitFor()
  assert.equal(
    await origin.getByRole('link', { name: 'Refund Desk' }).getAttribute('href'),
    '/admin/agent-store/refund-desk',
  )
  await origin.getByText('Version 2').waitFor()
  // A newer version is said, never applied: the agent is the team's own now.
  const newer = page.getByTestId('agent-store-origin-newer')
  await newer.getByText('Version 3 is listed').waitFor()
  assert.equal(
    await newer.getByRole('link', { name: 'See what changed' }).getAttribute('href'),
    '/admin/agent-store/refund-desk?tab=versions',
  )
  // What is still to set up leads to where it is set up.
  const pending = page.getByTestId('agent-store-origin-pending')
  assert.equal(await pending.getByRole('link', { name: 'Connect Zendesk' }).getAttribute('href'), '/admin/apps/zendesk')
  assert.equal(
    await pending.getByRole('link', { name: /^Needs: / }).getAttribute('href'),
    `/admin/agents/${AGENT}?tab=access`,
  )
  assert.equal(
    await pending.getByRole('link', { name: '1 schedule is switched off' }).getAttribute('href'),
    `/admin/agents/${AGENT}?tab=schedule`,
  )
  await shoot(page, viewport, 'agent-section-origin')

  // What it learned arrives in the background; the rest can be asked for.
  const learned = page.getByTestId('agent-store-origin-learned')
  await learned.getByText('4 of 6 things it learned were loaded').waitFor()
  await page.getByTestId('agent-store-load-rest').click()
  await learned.waitFor({ state: 'detached' })
  const posted = (await calls(page)).filter((call) => call.path.endsWith('/store/load-learned'))
  assert.equal(posted.length, 1)
  await page.close()

  const reader = await openAt(context, AT, { origin: 'pending', 'origin-reader': '1' })
  await reader.getByTestId('agent-store-origin-learned').getByText('4 of 6 things it learned were loaded').waitFor()
  assert.equal(await reader.getByTestId('agent-store-load-rest').count(), 0)
  assert.equal((await calls(reader)).filter((call) => call.path.endsWith('/store/load-learned')).length, 0)
  await shoot(reader, viewport, 'agent-section-reader')
  await reader.close()

  // Its listing is gone: the line says so and is no link.
  const gone = await openAt(context, AT, { origin: 'gone' })
  await gone.getByTestId('agent-store-origin').getByText('Its listing is no longer in Agents for hire.').waitFor()
  assert.equal(await gone.getByTestId('agent-store-origin').getByRole('link', { name: 'Refund Desk' }).count(), 0)
  assert.equal(await gone.getByTestId('agent-store-origin-newer').count(), 0)
  await gone.close()

  // A published agent says where it stands, and each line goes there.
  const published = await openAt(context, AT, { origin: 'published' })
  const section = published.getByTestId('agent-store-section')
  assert.equal(
    await section.getByTestId('agent-store-listed-line').getByRole('link').getAttribute('href'),
    '/admin/agent-store/refund-desk?tab=manage',
  )
  assert.equal(
    await section.getByTestId('agent-store-draft-line').getByRole('link').getAttribute('href'),
    `/admin/agents/${AGENT}/publish`,
  )
  await published.close()

  // An agent that is neither says nothing at all.
  const plain = await openAt(context, AT, { origin: 'none' })
  await plain.getByTestId('agent-section-host').waitFor()
  await plain.waitForLoadState('networkidle')
  assert.equal(await plain.getByTestId('agent-store-section').count(), 0)
  await plain.close()
}

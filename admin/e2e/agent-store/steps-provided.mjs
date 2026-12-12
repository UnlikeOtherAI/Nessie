import assert from 'node:assert/strict'
import { resolve } from 'node:path'

import { calls, leftTo, openAt, SCREENSHOTS } from './helpers.mjs'

/**
 * "Provided by Nessie" (docs/standards/nessie-recruits.md → "Shelf"): the
 * Sales Director's row in each state a person meets it in — one they can
 * hire, one that cannot be hired until its sales method is published (for a
 * member, and for a platform superuser who gets the link to the skill), one
 * this team already has, and one a reader who may not create agents sees —
 * then a store search that finds it, and a Hire that opens the new agent.
 */
const HIRED = '7a000000-0000-4000-8000-000000000001' // fixture-server.ts → HIRED_SALES_DIRECTOR

const shelfShot = async (page, viewport, name) => {
  // Centred, so the store's sticky toolbar does not cover it.
  await page.getByTestId('agent-store-provided').evaluate((shelf) => shelf.scrollIntoView({ block: 'center' }))
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(300)
  await page.screenshot({ animations: 'disabled', path: resolve(SCREENSHOTS, `${viewport.name}-provided-${name}.png`) })
}

const row = (page) => page.getByTestId('agent-store-provided').locator('[data-recruit="sales-director"]')

export const providedSteps = async (context, viewport) => {
  // Can hire: the row says what hiring does before the button does it.
  const hire = await openAt(context, '/admin/agent-store')
  await row(hire).getByText('Sales Director', { exact: true }).waitFor()
  await row(hire).getByText('After hiring, you choose where it works', { exact: false }).waitFor()
  await hire.getByTestId('recruit-hire-sales-director').waitFor()
  await shelfShot(hire, viewport, 'can-hire')

  // A search covers the shelf: "sales" finds the Sales Director above the published listings.
  await hire.getByTestId('agent-store-search-input').fill('sales')
  await row(hire).waitFor()
  await shelfShot(hire, viewport, 'search-sales')
  await hire.getByTestId('agent-store-search-input').fill('')
  await hire.getByTestId('recruit-hire-sales-director').waitFor()

  // Hire opens the new agent's page, and tells the person what happens next.
  await hire.getByTestId('recruit-hire-sales-director').click()
  await hire.getByTestId('left-to').waitFor()
  assert.equal(await leftTo(hire), `/admin/agents/${HIRED}`)
  const posted = await calls(hire)
  assert.deepEqual(posted.map((call) => `${call.method} ${call.path}`), ['POST /api/v1/agents/recruits/sales-director/hire'])
  await hire.close()

  // Not published yet, as an ordinary member: a sentence, no button, no link.
  const member = await openAt(context, '/admin/agent-store', { recruit: 'unavailable' })
  await member.getByTestId('recruit-unavailable-sales-director').waitFor()
  assert.equal(await member.getByTestId('recruit-hire-sales-director').count(), 0)
  assert.equal(await member.getByTestId('recruit-unavailable-sales-director').getByRole('link').count(), 0)
  await shelfShot(member, viewport, 'unavailable-member')
  await member.close()

  // Not published yet, as a platform superuser: the same sentence and the way to the skill.
  const superuser = await openAt(context, '/admin/agent-store', { recruit: 'unavailable', superAdmin: '1' })
  const link = superuser.getByTestId('recruit-unavailable-sales-director').getByRole('link', { name: 'Open the skill' })
  await link.waitFor()
  assert.match(await link.getAttribute('href'), /\/admin\/advanced\/skills\/7a000000-0000-4000-8000-000000000002$/)
  await shelfShot(superuser, viewport, 'unavailable-superuser')
  await superuser.close()

  // Already hired: the row opens the team's agent.
  const hired = await openAt(context, '/admin/agent-store', { recruit: 'hired' })
  await row(hired).getByText('In this team', { exact: true }).waitFor()
  assert.equal(await hired.getByTestId('recruit-hire-sales-director').count(), 0)
  await shelfShot(hired, viewport, 'hired')
  await row(hired).getByText('Sales Director', { exact: true }).click()
  await hired.getByTestId('left-to').waitFor()
  assert.equal(await leftTo(hired), `/admin/agents/${HIRED}`)
  await hired.close()

  // A reader who may not create agents reads what it does, with no button.
  const reader = await openAt(context, '/admin/agent-store', { recruit: 'reader' })
  await row(reader).getByText('Sales Director', { exact: true }).waitFor()
  assert.equal(await reader.getByTestId('recruit-hire-sales-director').count(), 0)
  await row(reader).getByText('Only people who can create agents in this team can hire it.').waitFor()
  await shelfShot(reader, viewport, 'cannot-hire')
  await reader.close()
}

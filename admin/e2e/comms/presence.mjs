// Presence in Clients (docs/plans/2026-09-28-comms/inbox.md §2–3,
// dashboard.md's Team members card): every teammate wears the one presence
// mark — on the Dashboard with when their state began, on an Inbox row's
// assignee, on the conversation header and in the assignee picker, which
// lists who is online first — and a customer gets only "Last active", in the
// header and in the customer panel, never a mark.
import { join } from 'node:path'

const assert = (value, message) => { if (!value) throw new Error(message) }

const MORGAN = '99999999-9999-4999-8999-999999999991'

const rest = async (page) => {
  await page.mouse.move(2, 2)
  await page.waitForTimeout(250)
}

export const walkPresence = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const fixture = createCommsFixtures()
  const { context, page } = await createPage(browser, fixture, 1440, 900)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))

  // The Dashboard: online, then away, then offline, each saying since when.
  await page.goto(`${adminUrl}/comms/dashboard`, { waitUntil: 'domcontentloaded' })
  const card = page.getByRole('region', { name: 'Team members' })
  await card.getByText('Sofia Rossi').waitFor()
  await card.locator('[data-presence="away"]').waitFor()
  const members = await card.locator('time').evaluateAll((times) => times.map((time) => {
    const row = time.closest('[class*="h-[60px]"]')
    return {
      name: row?.querySelector('.text-sm.font-semibold')?.textContent ?? '',
      presence: row?.querySelector('[data-presence]')?.getAttribute('data-presence') ?? null,
      since: time.textContent ?? '',
      dateTime: time.getAttribute('datetime'),
    }
  }))
  assert(JSON.stringify(members.map((member) => [member.name, member.presence])) === JSON.stringify([
    ['Alex Example', 'online'], ['Sofia Rossi', 'away'], ['Bram Nowak', 'offline'],
  ]), `the team card's order and marks: ${JSON.stringify(members)}`)
  assert(members.every((member) => member.since.startsWith('Since ')), `a member without "Since": ${JSON.stringify(members)}`)
  assert(members[2]?.dateTime === '2026-09-27T17:05:00.000Z', 'offline does not read from when they were last seen')
  await rest(page)
  await card.screenshot({ path: join(shots, 'presence-team-card.png') })

  // An Inbox row's assignee wears the mark; the customer's picture never does.
  await page.goto(`${adminUrl}/comms/inbox`, { waitUntil: 'domcontentloaded' })
  const morgan = page.locator(`a[href^="/comms/conversations/${MORGAN}"]`).first()
  await morgan.waitFor()
  assert(await morgan.locator('[data-presence]').getAttribute('data-presence') === 'online',
    'the assignee avatar on an Inbox row has no presence mark')
  const marks = await page.locator('a[href^="/comms/conversations/"]').evaluateAll((rows) =>
    rows.map((row) => row.querySelectorAll('[data-presence]').length))
  assert(marks.every((count) => count <= 1), `a row marks more than its assignee: ${JSON.stringify(marks)}`)
  await rest(page)
  await page.screenshot({ path: join(shots, 'presence-inbox-rows.png') })

  // The header: the customer's last message, never a dot; the assignee picker online first.
  await page.locator(`a[href^="/comms/conversations/${fixture.ids.conversation}"]`).first().click()
  const via = page.getByTestId('reader-via')
  await via.waitFor()
  assert((await via.textContent()).includes('Last active'), `the header has no Last active: ${await via.textContent()}`)
  assert(await page.locator('.comms-reader-header [data-presence]').count() === 0,
    'an unassigned conversation header draws a presence mark')
  await page.getByRole('button', { name: 'Assignee: Unassigned' }).click()
  await page.getByRole('menuitem', { name: 'Assign to me' }).waitFor()
  const choices = await page.locator('[role="menuitemradio"]').evaluateAll((items) => items.map((item) => [
    item.querySelector('.text-sm')?.textContent ?? '',
    item.querySelector('[data-presence]')?.getAttribute('data-presence') ?? null,
  ]))
  assert(JSON.stringify(choices) === JSON.stringify([
    ['Sofia Rossi', 'away'], ['Bram Nowak', 'offline'], ['Unassigned', null],
  ]), `the picker does not list who can answer first: ${JSON.stringify(choices)}`)
  assert(await page.getByRole('menuitem', { name: 'Assign to me' }).locator('[data-presence="online"]').count() === 1,
    'Assign to me does not show the person their own presence')
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(shots, 'presence-assignee-picker.png') })
  await page.getByRole('menuitemradio', { name: /Sofia Rossi/ }).click()
  await page.getByRole('button', { name: 'Assignee: Sofia Rossi' }).waitFor()
  assert(await page.locator('.comms-reader-header [data-presence]').first().getAttribute('data-presence') === 'away',
    'the header assignee has no presence mark')
  await rest(page)
  await page.locator('.comms-reader-header').screenshot({ path: join(shots, 'presence-reader-header.png') })

  // The customer panel says the same, under the customer's name.
  await page.getByRole('button', { name: 'Customer details' }).click()
  const lastActive = page.getByTestId('customer-last-active')
  await lastActive.waitFor()
  assert((await lastActive.textContent()).startsWith('Last active '), 'the customer panel has no Last active')
  await rest(page)
  await page.screenshot({ path: join(shots, 'presence-customer-panel.png') })

  assert(errors.length === 0, `Presence browser errors: ${errors.join('\n')}`)
  await context.close()
}

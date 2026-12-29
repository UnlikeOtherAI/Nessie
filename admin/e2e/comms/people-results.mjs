import assert from 'node:assert/strict'

const lists = {
  outreach: {
    action: /^Open /, search: 'Search recipients', empty: 'Nobody here.',
    filter: /^Failed/, filterLabel: 'Show recipients', detail: 'The provider refused it',
  },
  recipients: {
    action: /^Open /, search: 'Search recipients', empty: 'Nobody matches.',
    filter: /^Bounced/, detail: 'Address does not exist',
  },
  signups: {
    action: /^Actions for /, search: 'Search signups', empty: 'Nobody matches.',
    filter: /^Could not add/, detail: 'The CRM asks for an approval',
  },
  messages: {
    action: /^Open the message from /, search: 'Search messages', empty: 'No message matches.',
    filter: /^Asked for marketing/, detail: 'Marketing confirmed',
  },
}

/** An old result can open the wrong record, resend confirmation or mark someone else's message read. */
export const verifyPeopleResults = async ({ tab, width, open, list = 'recipients' }) => {
  const { action, search, empty, filter: name, filterLabel = 'Show', detail } = lists[list]
  const page = tab.locator('main')
  const actions = page.locator('table').getByRole('button', { name: action })
  const held = tab.locator('html[data-loading-people="true"]')
  const checkPending = async () => {
    await held.waitFor({ state: 'attached' })
    assert.equal(await actions.count(), 0, 'The old results were actionable while the next page was loading')
    assert.equal(await page.getByRole('button', { name: 'Show more', exact: true }).count(), 0)
    assert.equal(await page.getByText(empty, { exact: true }).count(), 0)
    await tab.evaluate(() => window.dispatchEvent(new Event('comms:show-people')))
  }

  await open()
  await actions.first().waitFor()
  await page.getByRole('searchbox', { name: search }).fill('not-a-match@example.test')
  assert.equal(await actions.count(), 0, 'The old results stayed actionable during the search delay')
  await checkPending()
  await page.getByText(empty, { exact: true }).waitFor()

  if (width >= 1000) {
    await open()
    await actions.first().waitFor()
    const filter = page.getByRole('radio', { name })
    if (await filter.isVisible()) {
      await filter.click()
    } else {
      await page.getByRole('button', { name: filterLabel, exact: true }).click()
      await tab.getByRole('option', { name }).click()
    }
    await checkPending()
    await actions.first().waitFor()
    await page.getByText(detail, { exact: false }).locator('visible=true').first().waitFor()
  }
}

/** Closing a confirmation must not arm Delete when another message opens, or on reopening the same message. */
export const verifyMessageConfirmation = async (tab) => {
  const messages = tab.locator('main table').getByRole('button', { name: lists.messages.action })
  const dialog = tab.getByRole('dialog')
  const ask = dialog.getByText('Delete this message for everyone?', { exact: true })
  for (const index of [0, 1, 1]) {
    await messages.nth(index).click()
    await dialog.getByText(index === 0 ? 'Hello, my order' : 'Do you run barista workshops', { exact: false }).waitFor()
    assert.equal(await ask.count(), 0, 'A message opened in the previous delete confirmation')
    await dialog.getByRole('link', { name: 'Reply by email' }).waitFor()
    await dialog.getByRole('button', { name: 'Delete message', exact: true }).click()
    await ask.waitFor()
    await tab.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  }
}

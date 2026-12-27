import assert from 'node:assert/strict'

const threadHref = '/channels/70000000-0000-4000-8000-000000000011/threads/70000000-0000-4000-8000-000000000012'

/** Work is readable on the ticket even without membership in its thread's channel. */
export const assertWorkThread = async (chip, state, linked) => {
  const link = chip.getByRole('link', { name: 'Open the work thread', exact: true })
  const anchors = chip.locator('a[href*="/threads/"]')
  try {
    // The chip can be laid out while the opening modal still hides its contents
    // from accessibility queries. A count alone never waits for the link.
    if (linked) await link.waitFor({ state: 'visible' })
    assert.equal(await link.count(), linked ? 1 : 0, 'accessible work thread links')
    assert.equal(await anchors.count(), linked ? 1 : 0, 'including hidden or differently named thread links')
    if (linked) {
      assert.equal(await link.getAttribute('href'), threadHref)
      await link.click({ trial: true })
    }
  } catch (cause) {
    const rows = await chip.evaluateAll(nodes => nodes.map(node => ({
      text: node.innerText,
      hidden: Boolean(node.closest('[aria-hidden="true"], [inert]')),
      anchors: Array.from(node.querySelectorAll('a'), a => [a.textContent, a.getAttribute('href')]),
    })))
    throw new Error(`${state}: the thread link is only for its readers. Chip: ${JSON.stringify(rows)}`, { cause })
  }
}

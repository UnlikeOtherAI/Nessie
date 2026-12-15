import assert from 'node:assert/strict'
import { resolve } from 'node:path'

export const checkOperatingProposal = async (page, screenshots) => {
  const proposal = page.getByTestId('operating-proposal')
  await proposal.locator('.team-diagram-svg svg').waitFor()
  const thumbnail = proposal.locator('.team-diagram-thumbnail-button')
  const box = await thumbnail.boundingBox()
  assert.ok(box && box.height <= 241, 'the whole structure fits in a compact thumbnail')
  assert.equal(await proposal.locator('.node').count(), 5)
  const nodeText = await proposal.locator('.node').allTextContents().then((values) => values.join(' '))
  assert.match(nodeText, /Internal\s*system/)
  assert.match(nodeText, /External\s*system/)
  assert.match(nodeText, /Needs\s*setup/)
  assert.match(nodeText, /Unverified/)
  assert.equal(await proposal.locator('.node[role="link"]').count(), 0)
  await page.getByRole('button', { name: 'Light', exact: true }).click()
  await proposal.screenshot({ path: resolve(screenshots, 'operating-proposal-light.png') })
  await thumbnail.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('dialog', { name: 'Proposed operating plan' }).locator('.team-diagram-svg svg').waitFor()
  assert.equal(await page.getByTestId('card-responses').textContent(), '0', 'expanding never accepts the proposal')
  await page.getByRole('dialog').getByRole('button', { name: 'Fit to screen', exact: true }).click()
  assert.equal(await page.getByRole('dialog').locator('.team-diagram-viewport').evaluate((element) =>
    element.scrollHeight <= element.clientHeight), true, 'Fit contains the complete graph vertically')
  await page.getByRole('dialog').screenshot({ path: resolve(screenshots, 'operating-proposal-expanded.png') })
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  assert.equal(await thumbnail.evaluate((element) => element === document.activeElement), true)
  await proposal.getByText('Read the plan, evidence and setup requirements', { exact: true }).click()
  await proposal.getByText('Verify webhook availability and permission before proposing automatic updates.', {
    exact: true,
  }).waitFor()
  await proposal.getByText('A browser session and an account allowed to edit tickets are still required.', {
    exact: true,
  }).waitFor()
  assert.equal(await page.getByTestId('card-responses').textContent(), '0')
  await proposal.getByText('Read the plan, evidence and setup requirements', { exact: true }).click()
  await page.getByRole('button', { name: 'Dark', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await proposal.screenshot({ path: resolve(screenshots, 'operating-proposal-phone-dark.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  for (const language of ['cs', 'de', 'fr', 'it', 'es', 'en-US', 'en-GB']) {
    await page.getByLabel('Language').selectOption(language)
    await proposal.locator('.team-diagram-svg svg').waitFor()
    assert.equal(await proposal.locator('.team-diagram-controls').evaluate((element) =>
      element.scrollWidth <= element.clientWidth), true)
  }
  await proposal.getByRole('button', { name: 'Edit', exact: true }).click()
  await proposal.getByText('Edit by Reviewer', { exact: false }).waitFor()
  assert.equal(await page.getByTestId('card-responses').textContent(), '1')
  assert.equal(await proposal.getByRole('button', { name: 'Accept', exact: true }).count(), 0)
  await proposal.locator('.team-diagram-svg svg').waitFor()
  await page.setViewportSize({ width: 1280, height: 1000 })
}

import assert from 'node:assert/strict'
import { resolve } from 'node:path'

const DESKTOP = { width: 1280, height: 1000 }
const PHONE = { width: 390, height: 844 }

/**
 * An agent nobody has given a sub-agent yet: the tab explains what one is and
 * offers the ready-made researcher where the person is standing. One press
 * makes it and connects it, and the chart and the list then show it by its
 * level, never a model name.
 */
export const checkFirstTimeSubAgents = async (page, screenshots) => {
  const first = page.getByTestId('sub-agents-first-time')
  await first.getByText(/This agent works alone/).waitFor()
  const readyMade = first.getByTestId('ready-made-sub-agents')
  await readyMade.getByText('Researcher', { exact: true }).waitFor()
  assert.equal(await first.locator('.team-diagram-svg').count(), 0, 'a team of one has nothing to draw')
  assert.equal(await first.getByRole('button', { name: 'Add sub-agent', exact: true }).count(), 0,
    'the first step is offered once, where the explanation ends')
  await first.getByRole('button', { name: 'Use an agent you already have', exact: true }).waitFor()
  await first.screenshot({ path: resolve(screenshots, 'first-time.png') })
  await page.setViewportSize(PHONE)
  await first.screenshot({ path: resolve(screenshots, 'first-time-phone.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.setViewportSize(DESKTOP)

  await readyMade.getByRole('button', { name: 'Add Researcher', exact: true }).click()
  const relationships = first.getByTestId('specialist-relationships')
  await relationships.getByRole('link', { name: 'Researcher', exact: true }).waitFor()
  await relationships.getByText(/Level: Low/).waitFor()
  await first.locator('.team-diagram-svg svg').waitFor()
  assert.equal(await first.locator('.node').count(), 2)
  // Each box draws its name in one style and what it does in another.
  assert.deepEqual(await first.locator('.node .team-diagram-name').allTextContents(), ['Marketing lead', 'Researcher'])
  assert.deepEqual(await first.locator('.node .team-diagram-caption').allTextContents(),
    ['plans campaigns', 'web research'])
  assert.equal(await first.getByTestId('ready-made-sub-agents').count(), 0,
    'the first-time offer gives way to the team once there is one')
  await first.screenshot({ path: resolve(screenshots, 'first-time-added.png') })
  await page.setViewportSize(PHONE)
  await first.screenshot({ path: resolve(screenshots, 'first-time-added-phone.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.setViewportSize(DESKTOP)
}

/**
 * An agent that already has a team: Add sub-agent offers the ready-made
 * researcher above the agents the person already has. Adding it closes the
 * dialog; the next time it opens that sub-agent instead of offering a second.
 */
export const checkReadyMadeInDialog = async (page, tab, screenshots) => {
  await tab.getByRole('button', { name: 'Add sub-agent', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Or use an agent you already have', { exact: true }).waitFor()
  assert.equal(await dialog.getByRole('switch').count(), 0, 'adding one never asks whether it may be used')
  const readyMade = dialog.getByTestId('ready-made-sub-agents')
  await readyMade.getByText('Researcher', { exact: true }).waitFor()
  await dialog.screenshot({ path: resolve(screenshots, 'add-sub-agent-dialog.png') })
  await readyMade.getByRole('button', { name: 'Add Researcher', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await tab.getByTestId('specialist-relationships').getByRole('link', { name: 'Researcher', exact: true }).waitFor()
  await tab.getByTestId('specialist-relationships').getByText(/Level: Low/).waitFor()
  assert.equal(await page.evaluate(() => window.__specialistFixture.snapshot().nodes
    .filter((node) => node.name === 'Researcher').length), 1)

  await tab.getByRole('button', { name: 'Add sub-agent', exact: true }).click()
  const again = page.getByRole('dialog').getByTestId('ready-made-sub-agents')
  await again.getByRole('link', { name: 'Open', exact: true }).waitFor()
  assert.equal(await again.getByRole('button', { name: 'Add Researcher', exact: true }).count(), 0,
    'an agent keeps one of each ready-made sub-agent')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
}

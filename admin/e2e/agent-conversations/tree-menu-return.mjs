import assert from 'node:assert/strict'

import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { shot } from './viewports.mjs'

const openAgentTree = async (page, agentId) => {
  const toggle = page.locator(`button[aria-controls="sidebar-agent-sessions-${agentId}"]:visible`).last()
  await toggle.waitFor({ timeout: 30_000 })
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
}

/** Tree selections leave through the same menu they entered from at every width. */
export const exerciseTreeMenuReturn = async ({ fixture, gallery, goto, screenshots, threadId, title }) => {
  const thread = `/channels/${fixture.dmRoom.id}/threads/${threadId}`
  await gallery.capture('tree-menu-return', async (page, viewport) => {
    await goto(page, '/channels')
    await openAgentTree(page, fixture.agent.id)
    const row = page.getByTestId('agent-session-sidebar-row').filter({ hasText: title }).last()
    await row.waitFor({ timeout: 30_000 })
    await row.click()
    await page.waitForURL((url) => url.pathname === thread)
    console.log('TREE DEBUG opened', viewport, await page.evaluate(() => ({
      url: location.pathname, history: history.state, length: history.length,
    })))
    await waitForStackSettled(page)
    await shot(page, screenshots, 'tree-menu-return', `${viewport}-conversation`)
    if (viewport === 'phone') {
      await page.getByRole('button', { name: 'Back to Channels' }).last().click()
    } else if (viewport === 'desktop') {
      await page.getByRole('button', { name: 'Back', exact: true }).first().click()
    } else {
      await page.goBack()
    }
    await page.waitForURL((url) => url.pathname === '/channels', { timeout: 10_000 }).catch(async () => {
      console.log('TREE DEBUG after back', viewport, await page.evaluate(() => ({
        url: location.pathname, history: history.state, length: history.length,
      })))
      throw new Error(`Back reached ${page.url()} at ${viewport}`)
    })
    await waitForStackSettled(page)
    assert.equal(await page.getByTestId('agent-session-sidebar-row').filter({ hasText: title }).count() > 0,
      true, `the ${viewport} menu keeps the selected conversation in its tree`)
  })

  // A phone can open the same tree in a drawer over an existing conversation.
  const phone = gallery.pages.phone
  await goto(phone, `/channels/${fixture.privateRoom.id}`)
  await phone.getByRole('button', { name: 'Open navigation' }).last().click()
  await openAgentTree(phone, fixture.agent.id)
  await phone.getByTestId('agent-session-sidebar-row').filter({ hasText: title }).last().click()
  await phone.waitForURL((url) => url.pathname === thread)
  await phone.goBack()
  await phone.waitForURL((url) => url.pathname === '/channels')
  await shot(phone, screenshots, 'tree-menu-return', 'phone-from-drawer-back')

  const home = `/channels/${fixture.dmRoom.id}`
  await goto(phone, home)
  const latest = phone.getByRole('switch', { name: 'Start with the latest conversation' }).last()
  await latest.waitFor({ timeout: 30_000 })
  await latest.click()
  assert.equal(await latest.getAttribute('aria-checked'), 'true')
  await goto(phone, '/channels')
  const agentRow = phone.locator('.sidebar-menu-row[data-menu-expanded] > button[data-menu-part="link"]:visible', {
    hasText: fixture.agent.name,
  }).first()
  await agentRow.click()
  await phone.waitForURL((url) => url.pathname === thread)
  await phone.getByRole('button', { name: 'Back to Channels' }).last().click()
  await phone.waitForURL((url) => url.pathname === '/channels')
  await shot(phone, screenshots, 'tree-menu-return', 'phone-latest-back')
}

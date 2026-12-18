import assert from 'node:assert/strict'

import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { shot } from './viewports.mjs'

const openAgentTree = async (page, agentId) => {
  const toggle = page.locator(`button[aria-controls="sidebar-agent-sessions-${agentId}"]:visible`).last()
  await toggle.waitFor({ timeout: 30_000 })
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
}

/** Tree selections leave through the same menu they entered from at every width. */
export const exerciseTreeMenuReturn = async ({ composer, fixture, gallery, goto, screenshots, threadId, title }) => {
  const thread = `/channels/${fixture.dmRoom.id}/threads/${threadId}`
  await gallery.capture('tree-menu-return', async (page, viewport) => {
    await goto(page, '/channels')
    await openAgentTree(page, fixture.agent.id)
    const row = page.getByTestId('agent-session-sidebar-row').filter({ hasText: title }).last()
    await row.waitFor({ timeout: 30_000 })
    await row.click()
    await page.waitForURL((url) => url.pathname === thread)
    await waitForStackSettled(page)
    await composer(page).waitFor({ timeout: 60_000 })
    await shot(page, screenshots, 'tree-menu-return', `${viewport}-conversation`)
    if (viewport === 'phone') {
      await page.getByRole('button', { name: 'Back to Channels' }).last().click()
    } else if (viewport === 'desktop') {
      await page.getByRole('button', { name: 'Back', exact: true }).first().click()
    } else {
      await page.goBack()
    }
    await page.waitForURL((url) => url.pathname === '/channels')
    await waitForStackSettled(page)
    assert.equal(await page.getByTestId('agent-session-sidebar-row').filter({ hasText: title }).count() > 0,
      true, `the ${viewport} menu keeps the selected conversation in its tree`)
  })

  // A menu choice from another room still puts the menu one browser Back away.
  const tablet = gallery.pages.tablet
  await goto(tablet, `/channels/${fixture.privateRoom.id}`)
  await openAgentTree(tablet, fixture.agent.id)
  await tablet.getByTestId('agent-session-sidebar-row').filter({ hasText: title }).last().click()
  await tablet.waitForURL((url) => url.pathname === thread)
  await tablet.goBack()
  await tablet.waitForURL((url) => url.pathname === '/channels')
  await waitForStackSettled(tablet)
  await shot(tablet, screenshots, 'tree-menu-return', 'tablet-from-room-back')

  // On a phone the room's Back doorway reveals the menu before selecting.
  const phone = gallery.pages.phone
  await goto(phone, `/channels/${fixture.privateRoom.id}`)
  await phone.getByRole('button', { name: 'Back to Channels' }).last().click()
  await phone.waitForURL((url) => url.pathname === '/channels')
  await openAgentTree(phone, fixture.agent.id)
  await phone.getByTestId('agent-session-sidebar-row').filter({ hasText: title }).last().click()
  await phone.waitForURL((url) => url.pathname === thread)
  await phone.goBack()
  await phone.waitForURL((url) => url.pathname === '/channels')
  await waitForStackSettled(phone)
  await shot(phone, screenshots, 'tree-menu-return', 'phone-from-room-back')

  const home = `/channels/${fixture.dmRoom.id}`
  await goto(phone, home)
  const latest = phone.getByRole('switch', { name: 'Start with the latest conversation' }).last()
  await latest.waitFor({ timeout: 30_000 })
  const saved = phone.waitForResponse((response) => response.request().method() === 'PATCH'
    && new URL(response.url()).pathname === `/api/v1/agents/channels/${fixture.dmRoom.id}/conversation-start`)
  await latest.click()
  const savedResponse = await saved
  assert.equal(savedResponse.status(), 200)
  assert.equal((await savedResponse.json()).data.startWithLatestConversation, true)
  await phone.waitForFunction(() => document.querySelector('[role="switch"]')?.getAttribute('aria-checked') === 'true')
  for (const viewport of ['desktop', 'tablet', 'phone']) {
    const page = gallery.pages[viewport]
    // On wide layouts Channels restores its active room. Enter from another
    // room: pressing the already-active DM deliberately opens its home so
    // the switch remains reachable even when this preference is on.
    const channelRead = page.waitForResponse((response) => response.request().method() === 'GET'
      && new URL(response.url()).pathname === '/api/v1/messaging/channels', { timeout: 15_000 }).catch(() => null)
    await goto(page, viewport === 'phone' ? '/channels' : `/channels/${fixture.privateRoom.id}`)
    const channelsAnswer = await channelRead
    assert.equal(channelsAnswer?.status(), 200)
    assert.equal((await channelsAnswer.json()).data.find((channel) => channel.id === fixture.dmRoom.id)
      ?.startWithLatestConversation, true)
    const agentRow = page.locator('.sidebar-menu-row[data-menu-expanded] > button[data-menu-part="link"]:visible', {
      hasText: fixture.agent.name,
    }).first()
    await agentRow.click()
    await page.waitForURL((url) => url.pathname === thread, { timeout: 30_000 })
    await composer(page).waitFor({ timeout: 60_000 })
    if (viewport === 'phone') {
      await page.getByRole('button', { name: 'Back to Channels' }).last().click()
    } else if (viewport === 'desktop') {
      await page.getByRole('button', { name: 'Back', exact: true }).first().click()
    } else {
      await page.goBack()
    }
    await page.waitForURL((url) => url.pathname === '/channels')
    await waitForStackSettled(page)
    await shot(page, screenshots, 'tree-menu-return', `${viewport}-latest-back`)
  }

  // The following home and naming cases use this same membership. Put its
  // initial choice back through the switch that changed it, and check the save.
  await goto(phone, home)
  await latest.waitFor({ timeout: 30_000 })
  assert.equal(await latest.getAttribute('aria-checked'), 'true')
  const [restored] = await Promise.all([
    phone.waitForResponse((response) => response.request().method() === 'PATCH'
      && new URL(response.url()).pathname === `/api/v1/agents/channels/${fixture.dmRoom.id}/conversation-start`),
    latest.click(),
  ])
  assert.equal(restored.status(), 200)
  assert.equal((await restored.json()).data.startWithLatestConversation, false)
}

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
    await waitForStackSettled(page)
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
  await shot(phone, screenshots, 'tree-menu-return', 'phone-from-room-back')

  const home = `/channels/${fixture.dmRoom.id}`
  await goto(phone, home)
  const latest = phone.getByRole('switch', { name: 'Start with the latest conversation' }).last()
  await latest.waitFor({ timeout: 30_000 })
  const saved = phone.waitForResponse((response) => response.request().method() === 'PATCH'
    && new URL(response.url()).pathname === `/api/channels/${fixture.dmRoom.id}/conversation-start`)
  await latest.click()
  const savedResponse = await saved
  console.log('LATEST DEBUG saved', savedResponse.status(), await savedResponse.text())
  assert.equal(savedResponse.status(), 200)
  await phone.waitForFunction(() => document.querySelector('[role="switch"]')?.getAttribute('aria-checked') === 'true')
  for (const viewport of ['desktop', 'tablet', 'phone']) {
    const page = gallery.pages[viewport]
    page.on('console', (message) => {
      if (message.text().startsWith('ENTRY DEBUG')) console.log(viewport, message.text())
    })
    // On wide layouts Channels restores its active room. Enter from another
    // room: pressing the already-active DM deliberately opens its home so
    // the switch remains reachable even when this preference is on.
    const channelRead = page.waitForResponse((response) => response.request().method() === 'GET'
      && new URL(response.url()).pathname === '/api/channels', { timeout: 15_000 }).catch(() => null)
    await goto(page, viewport === 'phone' ? '/channels' : `/channels/${fixture.privateRoom.id}`)
    const channelsAnswer = await channelRead
    console.log('LATEST DEBUG channels', viewport, channelsAnswer?.status(),
      channelsAnswer ? (await channelsAnswer.json()).data?.find((channel) => channel.id === fixture.dmRoom.id)
        ?.startWithLatestConversation : null)
    const agentRow = page.locator('.sidebar-menu-row[data-menu-expanded] > button[data-menu-part="link"]:visible', {
      hasText: fixture.agent.name,
    }).first()
    const latestRead = page.waitForResponse((response) => response.request().method() === 'GET'
      && new URL(response.url()).pathname === `/api/agents/${fixture.agent.id}/conversations`
      && new URL(response.url()).searchParams.get('channelId') === fixture.dmRoom.id,
    { timeout: 15_000 }).catch(() => null)
    console.log('LATEST DEBUG before', viewport, page.url())
    await agentRow.click()
    const answer = await latestRead
    console.log('LATEST DEBUG read', viewport, answer?.status(), answer ? (await answer.text()).slice(0, 700) : null,
      'after', page.url())
    await page.waitForURL((url) => url.pathname === thread, { timeout: 10_000 })
    if (viewport === 'phone') {
      await page.getByRole('button', { name: 'Back to Channels' }).last().click()
    } else if (viewport === 'desktop') {
      await page.getByRole('button', { name: 'Back', exact: true }).first().click()
    } else {
      await page.goBack()
    }
    await page.waitForURL((url) => url.pathname === '/channels')
    await shot(page, screenshots, 'tree-menu-return', `${viewport}-latest-back`)
  }
}

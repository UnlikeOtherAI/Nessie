import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'

const openConversationSection = async (page) => {
  const tab = page.getByTestId('channel-tab-conversations').last()
  if (!await tab.isVisible()) {
    await page.locator('.tabbar-trigger[aria-label="Channel sections"]:visible').last().click()
  }
  await tab.click()
}

/**
 * Real API/browser proof over persisted records supplied by the existing
 * agent-conversations fixture. No network interception or synthetic transcript.
 * Run after count-sensitive cases: the caller seeds two authorized exchanges
 * and an ordinary conversation in a second room before invoking this helper.
 */
export const exerciseAgentCommunicationHistory = async ({
  fixture, gallery, goto, setNavigationStyle, activeConversation, exchanges,
  otherConversation, openTreeMenu, screenshots,
}) => {
  assert.equal(exchanges.length, 2, 'two persisted exchanges with the same topic and different recipients')
  assert.equal(exchanges[0].title, exchanges[1].title)
  assert.notEqual(exchanges[0].correspondent, exchanges[1].correspondent)
  const activePath = `/channels/${fixture.dmRoom.id}/threads/${activeConversation.id}`
  await setNavigationStyle('classic')
  await gallery.capture('communications-classic', async (page, viewport) => {
    await goto(page, activePath)
    await page.locator('form.admin-compose:visible [contenteditable="true"]').last()
      .waitFor({ timeout: 60_000 })
    if (viewport !== 'desktop') await openConversationSection(page)
    const list = page.locator('[data-testid="agent-conversations-column"]:visible, [data-testid="agent-conversations-tab"]:visible')
      .last()
    await list.waitFor()
    const search = list.getByTestId('agent-conversations-browser-search')
    await search.fill(exchanges[0].title)
    for (const exchange of exchanges) {
      const row = list.getByTestId('agent-communication-row')
        .filter({ hasText: exchange.title }).filter({ hasText: exchange.correspondent })
      await row.waitFor()
    }
    const listShots = resolve(screenshots, 'communications-list')
    await mkdir(listShots, { recursive: true })
    await page.screenshot({ path: resolve(listShots, `${viewport}.png`) })
    const first = exchanges[0]
    await list.getByTestId('agent-communication-row')
      .filter({ hasText: first.title }).filter({ hasText: first.correspondent }).click()
    await page.waitForURL(new RegExp(`/communications/${encodeURIComponent(first.id)}$`, 'u'))
    const detail = page.getByTestId('agent-communication-detail').last()
    await detail.getByRole('article', { name: `Message from ${first.correspondent}` }).waitFor()
    assert.ok((await detail.innerText()).includes(first.brief), 'the full persisted brief is visible')
    assert.ok((await detail.innerText()).includes(first.result), 'the full persisted answer is visible')
    assert.ok(!(await detail.innerText()).includes('hidden-communication-prompt-canary'))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    const readerShots = resolve(screenshots, 'communications-reader')
    await mkdir(readerShots, { recursive: true })
    await page.screenshot({ path: resolve(readerShots, `${viewport}.png`) })
    const back = page.getByRole('button', { name: /^Back(?: to conversations)?$/ }).last()
    await back.click()
    await page.waitForURL(new RegExp(`/channels/${fixture.dmRoom.id}/threads/${activeConversation.id}`, 'u'))
    if (viewport !== 'desktop') {
      await openConversationSection(page)
    }
    await search.fill(otherConversation.title)
    const elsewhere = list.getByTestId('agent-conversation-column-row').filter({ hasText: otherConversation.title })
    await elsewhere.waitFor()
    assert.ok((await elsewhere.innerText()).includes(otherConversation.roomLabel), 'the destination room is named')
    await elsewhere.click()
    await page.waitForURL(new RegExp(`/channels/${otherConversation.channelId}/threads/${otherConversation.id}$`, 'u'))
    await page.getByText(otherConversation.body, { exact: false }).last().waitFor()
  })

  await setNavigationStyle('tree')
  await gallery.capture('communications-tree-doorway', async (page) => {
    await goto(page, activePath)
    await page.locator('form.admin-compose:visible [contenteditable="true"]').last()
      .waitFor({ timeout: 60_000 })
    if (await page.locator('[data-testid="agent-other-conversations"]:visible').count() === 0) {
      await openTreeMenu(page, fixture.agent)
    }
    const doorway = page.locator('[data-testid="agent-other-conversations"]:visible').last()
    await doorway.waitFor()
    await doorway.click()
    await page.waitForURL(new RegExp(`/admin/agents/${fixture.agent.id}/communications$`, 'u'))
    const history = page.getByTestId('agent-communication-history').last()
    await history.waitFor()
    for (const label of ['Right now', 'Idle and ready for its next request.', 'Runs that failed',
      'No messages yet', 'Agent Designer', 'Describe your agent…']) {
      assert.equal(await page.getByText(label, { exact: true }).count(), 0, `history excludes ${label}`)
    }
    assert.equal(await history.getByTestId('agent-conversations-browser-start').count(), 0)
    const row = history.getByTestId('agent-communication-row')
      .filter({ hasText: exchanges[0].title }).filter({ hasText: exchanges[0].correspondent }).last()
    await row.waitFor()
    await row.click()
    const detail = page.getByTestId('agent-communication-detail').last()
    await detail.getByText(exchanges[0].brief, { exact: false }).waitFor()
    assert.ok((await detail.innerText()).includes(exchanges[0].result))
    await page.getByRole('button', { name: /^Back(?: to conversations)?$/ }).last().click()
    await page.waitForURL(new RegExp(`/admin/agents/${fixture.agent.id}/communications$`, 'u'))
    await history.waitFor()
    await waitForStackSettled(page)
  })
}

import assert from 'node:assert/strict'

/**
 * Real API/browser proof over persisted records supplied by the existing
 * agent-conversations fixture. No network interception or synthetic transcript.
 * Run after count-sensitive cases: the caller seeds two authorized exchanges
 * and an ordinary conversation in a second room before invoking this helper.
 */
export const exerciseAgentCommunicationHistory = async ({
  fixture, gallery, goto, setNavigationStyle, activeConversation, exchanges, otherConversation, openTreeMenu,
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
    if (viewport !== 'desktop') await page.getByTestId('channel-tab-conversations').last().click()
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
    const first = exchanges[0]
    await list.getByTestId('agent-communication-row')
      .filter({ hasText: first.title }).filter({ hasText: first.correspondent }).click()
    await page.waitForURL(new RegExp(`/communications/${encodeURIComponent(first.id)}$`, 'u'))
    const detail = page.getByTestId('agent-communication-detail').last()
    await detail.getByRole('article', { name: `Message from ${first.correspondent}` }).waitFor()
    assert.ok((await detail.innerText()).includes(first.brief), 'the full persisted brief is visible')
    assert.ok((await detail.innerText()).includes(first.result), 'the full persisted answer is visible')
    const back = page.getByRole('button', { name: /^Back(?: to conversations)?$/ }).last()
    await back.click()
    await page.waitForURL(new RegExp(`/channels/${fixture.dmRoom.id}/threads/${activeConversation.id}`, 'u'))
    if (viewport !== 'desktop') {
      const section = page.getByTestId('channel-tab-conversations').last()
      if (await section.getAttribute('aria-selected') !== 'true') await section.click()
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
    await page.waitForURL(new RegExp(`/admin/agents/${fixture.agent.id}\\?tab=activity$`, 'u'))
    await page.getByTestId('agent-communication-row')
      .filter({ hasText: exchanges[0].title }).filter({ hasText: exchanges[0].correspondent }).last().waitFor()
  })
}

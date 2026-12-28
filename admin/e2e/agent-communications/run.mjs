import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'

const origin = process.env.NESSIE_COMMUNICATION_UI_URL ?? 'http://localhost:5467'
const artifacts = process.env.NESSIE_COMMUNICATION_ARTIFACTS
if (!artifacts) throw new Error('NESSIE_COMMUNICATION_ARTIFACTS must name a durable directory outside the worktree')
await mkdir(artifacts, { recursive: true })
const agentId = '00000000-0000-4000-8000-000000000001'
const specialistId = '00000000-0000-4000-8000-000000000002'
const threadId = '00000000-0000-4000-8000-000000000004'
const summary = {
  id: 'delegation:assignment', title: 'Compare the release options', lastActivityAt: '2026-10-02T12:00:00Z',
  participants: [{ id: agentId, name: 'Coordinator' }, { id: specialistId, name: 'Researcher' }],
  lastMessagePreview: 'The full recommendation is ready.', threadId,
  channel: { id: '00000000-0000-4000-8000-000000000005', label: 'Release planning' },
}
const secondSummary = {
  ...summary, id: 'delegation:design-review',
  participants: [summary.participants[0], { id: '00000000-0000-4000-8000-000000000006', name: 'Designer' }],
}
const fullBrief = 'Compare both release options. Include the evidence, the risks and the final recommendation. '.repeat(20)
const result = 'Doporučuji druhou možnost. Podklady a konkrétní omezení jsou zde.'
const detail = { ...summary, messages: [
  { id: 'brief', agentId, threadId, content: fullBrief, createdAt: '2026-10-02T11:00:00Z' },
  { id: 'answer', agentId: specialistId, threadId, content: result, createdAt: '2026-10-02T12:00:00Z' },
] }
const browser = await launchBrowser()
try {
  for (const [name, width] of [['desktop', 1280], ['phone', 390]]) {
    const context = await browser.newContext({
      locale: 'en-GB', viewport: { width, height: 844 }, hasTouch: name === 'phone',
    })
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
    const page = await context.newPage()
    const errors = []
    page.on('console', (message) => { if (message.type() === 'error') console.error(message.text()) })
    page.on('pageerror', (error) => { errors.push(String(error)); console.error(String(error)) })
    let realistic = false
    let failed = false
    let denied = false
    let pageTwo = false
    let withheld = false
    let olderFailure = 0
    const cursors = []
    await context.route('**/api/**', async (route) => {
      const url = new URL(route.request().url())
      if (!url.pathname.startsWith('/api/')) return route.continue()
      const send = (data, meta) => route.fulfill({
        json: { data, ...(meta ? { meta: { prevCursor: null, ...meta } } : {}) },
      })
      if (url.pathname.endsWith('/conversations')) return send([], { hasMore: false, nextCursor: null })
      if (url.pathname.endsWith('/communications')) {
        cursors.push(url.searchParams.get('cursor'))
        if (failed) return route.fulfill({ status: 503, json: { error: { message: 'Unavailable' } } })
        const searched = url.searchParams.get('q')
        if (searched) return send({ items: [] }, { hasMore: false, nextCursor: null })
        if (url.searchParams.has('cursor')) {
          if (olderFailure) return route.fulfill({ status: olderFailure, json: { error: { message: 'Unavailable' } } })
          pageTwo = true
          return send({ items: [{ ...summary, id: 'mailbox:older', title: 'An older exchange' }] }, { hasMore: false, nextCursor: null })
        }
        return send({ items: withheld ? [] : [summary, secondSummary] }, { hasMore: true, nextCursor: 'older' })
      }
      if (url.pathname.includes('/communications/')) {
        if (denied) return route.fulfill({ status: 403, json: { error: { message: 'Forbidden' } } })
        return send(realistic ? { ...detail, messages: [
          { ...detail.messages[0], content: 'Compare a phased rollout with a full launch. Which gives the team a safer release next week?' },
          { ...detail.messages[1], content: 'I recommend a phased rollout, starting with the existing pilot group on Monday. That gives us two days to check the new conversation browser against real usage before making it available to everyone.\n\nThe full launch would reach people sooner, but a navigation problem would affect the whole team at once. The pilot should cover phone and desktop, shared rooms, and permission changes during a session.\n\nIf those checks pass by Wednesday, expand access on Thursday. Keep the previous navigation available until the support team confirms there are no blocked conversations.' },
        ] } : detail)
      }
      return send([])
    })
    await page.goto(`${origin}/e2e/agent-communications/index.html`)
    const row = page.getByTestId('agent-communication-row').filter({ hasText: summary.title }).filter({ hasText: 'Researcher' })
    await row.waitFor().catch(async (error) => {
      console.error('Fixture body:', await page.locator('body').innerText())
      await page.screenshot({ path: resolve(artifacts, `${name}-failure.png`), fullPage: true })
      throw error
    })
    assert.match(await row.innerText(), /Release planning/)
    assert.doesNotMatch(await row.innerText(), /Coordinator/)
    const otherRecipient = page.getByTestId('agent-communication-row')
      .filter({ hasText: summary.title }).filter({ hasText: 'Designer' })
    await otherRecipient.waitFor()
    assert.equal(await page.getByTestId('agent-communication-row').filter({ hasText: summary.title }).count(), 2)
    await page.getByTestId('agent-conversation-list-more').click()
    await page.getByTestId('agent-communication-row').filter({ hasText: 'An older exchange' }).waitFor()
    assert.equal(pageTwo, true)
    await page.screenshot({ path: resolve(artifacts, `${name}-list.png`), fullPage: true })
    await row.click()
    const transcript = page.getByTestId('agent-communication-detail')
    await transcript.waitFor()
    await page.getByRole('article', { name: 'Message from Coordinator' }).waitFor()
    await page.getByRole('article', { name: 'Message from Researcher' }).waitFor()
    assert.ok((await page.locator('#msg-brief').innerText()).includes(fullBrief.trim()))
    assert.ok((await transcript.innerText()).includes(result))
    assert.equal(await transcript.getByRole('button', { name: /Add reaction|Reply|Edit|Delete/, includeHidden: true }).count(), 0)
    assert.equal(await transcript.getByRole('button', { name: 'Copy message', exact: true, includeHidden: true }).count(), 2)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.screenshot({ path: resolve(artifacts, `${name}-exchange.png`), fullPage: true })
    const answer = page.locator('#msg-answer')
    await answer.scrollIntoViewIfNeeded()
    if (name === 'phone') await answer.tap()
    else await answer.hover()
    await answer.getByRole('button', { name: 'Copy message', exact: true }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), result)
    await page.screenshot({ path: resolve(artifacts, `${name}-answer.png`), fullPage: true })
    await page.getByRole('button', { name: /^Back(?: to conversations)?$/ }).last().click()
    await row.waitFor()
    const search = page.getByTestId('agent-conversations-browser-search')
    await search.fill('není tu žádná shoda')
    await page.getByText('No conversations match your search', { exact: true }).waitFor()
    await search.fill('')
    await row.waitFor()
    realistic = true
    await page.reload()
    await row.waitFor()
    await row.click()
    await page.getByText('I recommend a phased rollout', { exact: false }).waitFor()
    await page.screenshot({ path: resolve(artifacts, `${name}-realistic-exchange.png`), fullPage: true })
    await page.getByRole('button', { name: /^Back(?: to conversations)?$/ }).last().click()
    await row.waitFor()
    denied = true
    // Clear the detail cache by reloading the isolated fixture before re-entering.
    await page.reload()
    await row.waitFor()
    await row.click()
    await page.getByText('Couldn’t load this conversation.', { exact: false }).waitFor()
    assert.equal(await page.locator('#msg-brief').count(), 0)
    await page.screenshot({ path: resolve(artifacts, `${name}-denied.png`), fullPage: true })
    await page.getByRole('button', { name: /^Back(?: to conversations)?$/ }).last().click()
    await row.waitFor()
    failed = true
    await page.reload()
    await page.getByText('Couldn’t load these conversations.', { exact: true }).waitFor()
    failed = false
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
    await row.waitFor()
    const rows = page.getByTestId('agent-communication-row')
    const more = page.getByTestId('agent-conversation-list-more')
    const retry = page.getByRole('button', { name: 'Try again', exact: true })
    for (const surface of ['', '?activity']) {
      for (const hideFirstPage of [false, true]) {
        withheld = hideFirstPage
        cursors.length = 0
        olderFailure = 503
        await page.goto(`${origin}/e2e/agent-communications/index.html${surface}`)
        await more.waitFor()
        assert.equal(await rows.count(), withheld ? 0 : 2)
        await more.click()
        await retry.waitFor()
        assert.equal(await more.count(), 0)
        assert.equal(await rows.count(), withheld ? 0 : 2)
        assert.equal(await page.getByText('No conversations yet', { exact: true }).count(), 0)
        if (withheld && surface) await page.screenshot({ path: resolve(artifacts, `${name}-older-retry.png`) })
        olderFailure = 0
        await retry.click()
        await rows.filter({ hasText: 'An older exchange' }).waitFor()
        assert.deepEqual(cursors, [null, 'older', 'older'])
        assert.equal(await rows.count(), withheld ? 1 : 3)
        assert.equal(await retry.count(), 0)
      }
      withheld = false
      olderFailure = 403
      await page.reload()
      await row.waitFor()
      await more.click()
      await retry.waitFor()
      assert.equal(await rows.count(), 0, 'the list drops previously visible exchanges after access is refused')
    }
    // Check the self-contained manual fixture as well as the intercepted HTTP journey.
    await page.clock.install()
    for (const sample of ['retry', 'withheld', 'refused', 'refused-refresh']) {
      await page.goto(`${origin}/e2e/agent-communications/index.html?sample=${sample}`)
      const ongoing = page.getByTestId('agent-conversation-ongoing')
      const october = page.getByText('October timetable', { exact: true })
      const showMore = page.getByTestId('agent-conversation-ongoing-more')
      const note = page.getByTestId('agent-conversation-ongoing-note')
      await rows.filter({ hasText: 'Compare the timetables' }).waitFor()
      await showMore.waitFor()
      assert.equal(await october.count(), sample === 'withheld' ? 0 : 1)
      if (sample === 'refused-refresh') {
        // A reader can stay on the list through a refresh before paging.
        await page.clock.fastForward(21_000)
        await page.waitForFunction(() => window.__communicationReads.first >= 2)
        await page.clock.runFor(250)
      }
      await showMore.click()
      await note.waitFor()
      assert.equal(await october.count(), sample === 'retry' ? 1 : 0)
      assert.equal(await showMore.count(), 0)
      assert.equal(await rows.count(), 1)
      if (sample !== 'refused') {
        // A complete poll of the first page cannot fulfill the missing second one.
        const before = await page.evaluate(() => window.__communicationReads.first)
        await page.clock.fastForward(21_000)
        await page.waitForFunction(previous => window.__communicationReads.first > previous, before)
        await page.clock.runFor(250)
        assert.equal(await page.evaluate(() => window.__communicationReads.older), 1)
        assert.equal(await note.isVisible(), true)
        assert.equal(await showMore.count(), 0)
        assert.equal(await october.count(), sample === 'retry' ? 1 : 0)
      }
      await note.getByRole('button', { name: 'Try again' }).click()
      if (sample === 'refused' || sample === 'refused-refresh') {
        await october.waitFor()
        await showMore.click()
      }
      await ongoing.getByText('September timetable', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.__communicationReads.older), 2)
      assert.equal(await note.count(), 0)
      assert.equal(await showMore.count(), 0)
      assert.equal(await october.count(), sample === 'withheld' ? 0 : 1)
    }
    // A first-page poll in flight cannot consume either Show more or Try again.
    await page.goto(`${origin}/e2e/agent-communications/index.html?sample=withheld&holdPoll`)
    const nextPage = page.getByTestId('agent-conversation-ongoing-more')
    const tryAgain = page.getByTestId('agent-conversation-ongoing-note').getByRole('button', { name: 'Try again' })
    const september = page.getByTestId('agent-conversation-ongoing').getByText('September timetable', { exact: true })
    await nextPage.waitFor()
    for (const [index, action] of [nextPage, tryAgain].entries()) {
      await page.clock.fastForward(21_000)
      await page.waitForFunction(() => typeof window.__communicationReads.resume === 'function')
      await action.click()
      await page.waitForFunction(expected => window.__communicationReads.older === expected, index + 1)
      await (index === 0 ? tryAgain : september).waitFor()
      await page.evaluate(() => window.__communicationReads.resume())
      await page.clock.runFor(250)
      assert.equal(await page.evaluate(() => window.__communicationReads.older), index + 1)
      assert.equal(await nextPage.count(), 0)
    }
    assert.equal(await september.count(), 1)
    assert.equal(await tryAgain.count(), 0)
    await page.goto(`${origin}/e2e/agent-communications/index.html?activity&sample=detail`)
    await rows.filter({ hasText: 'Compare the timetables' }).click()
    await page.getByTestId('agent-communication-detail').getByRole('button', { name: 'Retry' }).click()
    await page.locator('#msg-answer').getByText('The morning train arrives first.').waitFor()
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Agent communication desktop/phone fixture passed; evidence: ${artifacts}`)
} finally {
  await browser.close()
}

import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'

import { ALPHA_QUESTION, BETA_QUESTION, RENAMED_TITLE } from './fixture.mjs'

/**
 * An agent DM's own list of its conversations: a column on the left where the
 * page has room for one beside the conversation (the suite's 1280 px desktop),
 * and the DM's first section where it has not (768 px tablet, 390 px phone) —
 * the one its home opens on, and still offered inside a conversation. (That a
 * DM nobody has talked in shows neither is asserted at the suite's start.)
 *
 * Both are searched on the server and paged 30 at a time, so this seeds a
 * history longer than one page — last in the suite, after every case that
 * counts rows — and proves "Show more" reaches it and a search reaches rows no
 * page has loaded.
 *
 * The column and the section are Classic's: `run.mjs` switches the account to
 * Classic for this and back to Tree after it, since a reader who prefers Tree
 * has neither.
 */

/** Every built-in palette (`THEME_IDS` less `organization` and `system`). */
const BUILT_IN_THEMES = [
  'nessie', 'nebula', 'midnight', 'daylight', 'blckwhte', 'forest', 'ocean',
  'sunset', 'rose', 'graphite', 'sandstone', 'contrast',
]

/** The themes photographed as well as measured: light, navy, black, warm. */
const SHOT_THEMES = ['nessie', 'midnight', 'contrast', 'sandstone']

/** More than one page of history (`AGENT_CONVERSATION_BROWSER_PAGE_SIZE` is 30). */
const ARCHIVE_COUNT = 34
const ARCHIVE_TITLE = (index) => `Archived plan ${String(index + 1).padStart(2, '0')}`

const columnRows = (scope) => scope.locator('[data-testid="agent-conversation-column-row"]')

const settledCount = async (page, scope, expected, label) => {
  await page.waitForFunction(
    ({ count, selector }) => document.querySelectorAll(selector).length === count,
    { count: expected, selector: `${scope} [data-testid="agent-conversation-column-row"]` },
    { timeout: 30_000 },
  ).catch(() => {})
  const titles = await page.locator(`${scope} [data-testid="agent-conversation-column-row"]`).allInnerTexts()
  assert.equal(titles.length, expected, `${label}: ${JSON.stringify(titles)}`)
  return titles
}

/**
 * Type a search and wait for the server's answer to it, not the previous one:
 * one for Ongoing and one for the chats, the two reads the list is made of.
 */
const searchFor = async (page, scope, text) => {
  const answered = Promise.all(['only', 'exclude'].map((half) => page.waitForResponse((response) => {
    const url = new URL(response.url())
    return url.pathname.endsWith('/conversations') && url.searchParams.get('q') === text.trim()
      && url.searchParams.get('bound') === half
  }, { timeout: 30_000 })))
  await page.locator(`${scope} [data-testid="agent-conversations-browser-search"]`).fill(text)
  await answered
}

export const seedConversationArchive = async (prisma, fixture) => {
  // Older than everything the suite has said, so they sort below it and the
  // first page is the conversations the earlier cases made.
  const base = Date.parse('2024-01-01T00:00:00.000Z')
  for (let index = 0; index < ARCHIVE_COUNT; index += 1) {
    const createdAt = new Date(base - index * 60_000)
    await prisma.thread.create({
      data: {
        agentId: fixture.agent.id,
        channelId: fixture.dmRoom.id,
        createdAt,
        startedByUserId: fixture.owner.id,
        title: ARCHIVE_TITLE(index),
        messages: {
          create: {
            content: index === ARCHIVE_COUNT - 1 ? 'the oldest plan mentions a zebra crossing' : `plan ${index + 1}`,
            createdAt,
            role: 'user',
            userId: fixture.owner.id,
          },
        },
      },
    })
  }
}

export const exerciseHomeColumn = async ({ fixture, gallery, goto, prisma, screenshots }) => {
  await seedConversationArchive(prisma, fixture)
  const home = `/channels/${fixture.dmRoom.id}`
  const oldestTitle = ARCHIVE_TITLE(ARCHIVE_COUNT - 1)

  await gallery.capture('home-column', async (page, viewport) => {
    await goto(page, home)
    const wide = viewport === 'desktop'
    const scope = wide ? '[data-testid="agent-conversations-column"]' : '[data-testid="agent-conversations-tab"]'
    const list = page.locator(scope).last()
    await list.waitFor({ timeout: 60_000 })

    if (wide) {
      assert.equal(await page.locator('[data-testid="channel-tab-conversations"]').count(), 0,
        'with a column there is no Conversations tab')
      const homeBox = page.getByTestId('agent-session-home').locator('form.admin-compose')
      assert.equal(await homeBox.count(), 1, 'beside the column the home is a message box')
      assert.equal(await page.getByTestId('agent-session-home')
        .getByRole('switch', { name: 'Start with the latest conversation' }).count(), 1,
      'and, now the DM holds conversations, the switch for its latest one')
    } else {
      assert.equal(await page.locator('[data-testid="agent-conversations-column"]').count(), 0,
        `no column on a ${viewport}`)
      assert.equal(await page.getByTestId('agent-session-home').count(), 0,
        `the home opens on its Conversations tab (${viewport})`)
    }

    // One page, then a link for the rest of the history. A page is 30 chats;
    // Ongoing above them shows at most five rows until its own Show more,
    // so the rows on screen are counted against each other, not against 30.
    const more = list.getByTestId('agent-conversation-list-more')
    await more.waitFor({ timeout: 30_000 })
    const firstPage = await columnRows(list).allInnerTexts()
    assert.ok(firstPage.length > 20 && firstPage.length <= 35,
      `one page of history (${viewport}): ${firstPage.length}`)
    assert.ok(!firstPage.some((row) => row.includes(oldestTitle)), `the oldest is not loaded yet (${viewport})`)
    assert.equal((await more.innerText()).trim(), 'Show more', `the pager is a quiet Show more row (${viewport})`)
    await more.click()
    await page.waitForFunction(
      ({ count, selector }) => document.querySelectorAll(selector).length > count,
      { count: firstPage.length, selector: `${scope} [data-testid="agent-conversation-column-row"]` },
      { timeout: 30_000 },
    )
    const bothPages = await columnRows(list).allInnerTexts()
    assert.ok(bothPages.some((row) => row.includes(oldestTitle)),
      `"Show more" reaches the oldest conversation (${viewport})`)

    // A search is the server's: a name, the words said in one, and nothing.
    await searchFor(page, scope, RENAMED_TITLE.toUpperCase())
    const named = await settledCount(page, scope, 1, `a search by name (${viewport})`)
    assert.ok(named[0]?.includes(RENAMED_TITLE))
    // The renamed conversation no longer carries its first message as its
    // name, so this match is the message itself.
    await searchFor(page, scope, ALPHA_QUESTION.split(' ').slice(1).join(' '))
    const said = await columnRows(list).allInnerTexts()
    assert.ok(said.some((row) => row.includes(RENAMED_TITLE)),
      `a search reaches what was said in a conversation (${viewport}): ${JSON.stringify(said)}`)
    await searchFor(page, scope, 'zebra')
    const oldest = await settledCount(page, scope, 1, `a search reaches unloaded history (${viewport})`)
    assert.ok(oldest[0]?.includes(oldestTitle))
    await searchFor(page, scope, 'no conversation says this')
    await list.getByText('No conversations match your search').waitFor({ timeout: 30_000 })
    await page.locator(`${scope} [data-testid="agent-conversations-browser-search"]`).fill('')
    await settledCount(page, scope, bothPages.length, `clearing the search restores the list (${viewport})`)
  })

  // Opening a conversation from the column keeps the column, marking the row.
  const desktop = gallery.pages.desktop
  const column = desktop.locator('[data-testid="agent-conversations-column"]')
  await columnRows(column).filter({ hasText: RENAMED_TITLE }).first().click()
  await desktop.waitForURL(/\/threads\/[0-9a-f-]{36}$/u)
  // The rows' previews quote the same words, so the feed is waited on by its
  // own marker, and the mark by the row that carries it.
  await desktop.locator('[data-testid="channel-content-scroll"]').getByText(ALPHA_QUESTION).first()
    .waitFor({ timeout: 60_000 })
  const marked = column.locator('[data-testid="agent-conversation-column-row"][aria-current="true"]')
  await marked.waitFor({ timeout: 30_000 })
  assert.ok((await marked.innerText()).includes(RENAMED_TITLE),
    'the conversation on screen is marked in the column')
  await desktop.screenshot({ path: `${screenshots}/home-column/desktop-conversation.png` })
  const renamedPath = new URL(desktop.url()).pathname

  // The column is a plane one small step off the page in every theme: 1–10 %
  // off the page's own colour, toward its text — darker on a light page,
  // lighter on a dark one (`.agent-conversations-browser` in styles.css).
  // `ThemeProvider` writes the account's theme back whenever its effect runs,
  // so a reading counts only if the theme it names was still applied when it
  // was taken — and the screenshot beside it too.
  const originalTheme = await desktop.evaluate(() => document.documentElement.dataset.theme ?? '')
  const readings = []
  for (const theme of BUILT_IN_THEMES) {
    let reading = null
    for (let attempt = 0; attempt < 6 && !reading; attempt += 1) {
      await desktop.evaluate((id) => { document.documentElement.dataset.theme = id }, theme)
      // Theme colours are registered properties that ease over 300 ms.
      await desktop.waitForTimeout(450)
      reading = await desktop.evaluate((id) => {
        if (document.documentElement.dataset.theme !== id) return null
        const column = document.querySelector('[data-testid="agent-conversations-column"]')
        const probe = document.createElement('div')
        probe.style.background = 'var(--main)'
        column.parentElement.appendChild(probe)
        const channels = (value) => {
          const numbers = (value.match(/-?[\d.]+/g) ?? []).map(Number)
          return value.startsWith('color(') ? numbers.slice(0, 3).map((n) => n * 255) : numbers.slice(0, 3)
        }
        const read = {
          page: channels(getComputedStyle(probe).backgroundColor),
          plane: channels(getComputedStyle(column).backgroundColor),
        }
        probe.remove()
        return read
      }, theme)
      if (reading && SHOT_THEMES.includes(theme)) {
        await desktop.screenshot({ path: `${screenshots}/home-column/desktop-theme-${theme}.png` })
        const stayed = await desktop.evaluate((id) => document.documentElement.dataset.theme === id, theme)
        if (!stayed) reading = null
      }
    }
    assert.ok(reading, `the ${theme} theme stayed applied long enough to be measured`)
    const lightness = (rgb) => (rgb[0] + rgb[1] + rgb[2]) / 3 / 255
    const delta = lightness(reading.plane) - lightness(reading.page)
    readings.push({ theme, ...reading, delta: Number(delta.toFixed(4)) })
    assert.ok(Math.abs(delta) >= 0.01 && Math.abs(delta) <= 0.1,
      `the column is 1–10 % off the page in ${theme}: ${JSON.stringify({ ...reading, delta })}`)
    assert.equal(delta > 0, lightness(reading.page) < 0.5,
      `the column steps toward the text in ${theme}: lighter on a dark page, darker on a light one`)
  }
  await writeFile(`${screenshots}/home-column/theme-planes.json`, `${JSON.stringify(readings, null, 2)}\n`)
  await desktop.evaluate((id) => { document.documentElement.dataset.theme = id }, originalTheme)

  // Inside a conversation, where there is no column, the list is still the
  // first section: narrowing a window must never take it away. The
  // conversation on screen is the marked row, and a row switches to its own.
  for (const viewport of ['tablet', 'phone']) {
    const page = gallery.pages[viewport]
    await goto(page, `${renamedPath}?tab=conversations`)
    // The topmost screen's copy: a phone keeps the DM home mounted beneath.
    const tab = page.locator('[data-testid="agent-conversations-tab"]').last()
    await tab.waitFor({ timeout: 60_000 })
    const current = tab.locator('[data-testid="agent-conversation-column-row"][aria-current="true"]')
    await current.waitFor({ timeout: 30_000 })
    assert.ok((await current.innerText()).includes(RENAMED_TITLE),
      `inside a conversation its own row is marked (${viewport})`)
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'conversations',
      `the section stays offered inside a conversation (${viewport})`)
    await page.screenshot({ path: `${screenshots}/home-column/${viewport}-in-conversation.png` })
    const before = page.url()
    await columnRows(tab).filter({ hasText: BETA_QUESTION }).first().click()
    await page.waitForURL((url) => url.href !== before && /\/threads\/[0-9a-f-]{36}$/u.test(url.pathname))
    await page.locator('[data-testid="channel-content-scroll"]').last().getByText(BETA_QUESTION).first()
      .waitFor({ timeout: 60_000 })
  }

  // On a phone the Messages section is still the home's prompts, and its
  // message box stands under them at the bottom edge, like any chat's.
  const phone = gallery.pages.phone
  await goto(phone, `${home}?tab=messages`)
  const prompts = phone.getByTestId('agent-session-home').last()
  await prompts.waitFor({ timeout: 60_000 })
  assert.equal(await prompts.locator('form.admin-compose').count(), 0, 'the phone home holds no box of its own')
  const phoneBox = await phone.locator('form.admin-compose:visible').last().boundingBox()
  const phonePrompts = await prompts.boundingBox()
  assert.ok(phoneBox && phonePrompts && phoneBox.y >= phonePrompts.y + phonePrompts.height - 1,
    'the message box stands below the phone home')
  await phone.screenshot({ path: `${screenshots}/home-column/phone-messages.png` })
}

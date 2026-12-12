// The Clients Inbox layout (docs/plans/2026-09-28-comms/inbox.md §7): the
// sort menu and its per-browser memory, the state menu and search, the
// one-row header, the bubble timeline and the reply card with its `/`
// shortcut — asserted at 1440, then photographed at every width and theme.
import { join } from 'node:path'

const SIZES = [
  { name: '1440', width: 1440, height: 900 },
  { name: '1280', width: 1280, height: 800 },
  { name: '768', width: 768, height: 1024 },
  { name: '390', width: 390, height: 844 },
]
const THEMES = [{ name: 'light', theme: 'nessie' }, { name: 'dark', theme: 'midnight' }]
const SORT_KEY = 'nessie.admin.comms.inbox-sort'

const assert = (value, message) => { if (!value) throw new Error(message) }

const lastList = (fixture) => new URLSearchParams(fixture.calls
  .filter((call) => call.method === 'GET' && call.pathname === '/api/v1/comms/conversations').at(-1)?.search ?? '')

const openInbox = async (page, adminUrl, query = '') => {
  await page.goto(`${adminUrl}/comms/inbox${query}`, { waitUntil: 'domcontentloaded' })
  await page.getByText('Casey Morgan').first().waitFor()
}

const caseyRow = (page, fixture) => page.locator(`a[href^="/comms/conversations/${fixture.ids.conversation}"]`).first()
const MORGAN = '99999999-9999-4999-8999-999999999991'

/** What a queue row shows of its unread count, stage, subject and direction (inbox.md §2). */
const rowFacts = (page, id) => page.locator(`a.comms-queue-row[href^="/comms/conversations/${id}"]`).first()
  .evaluate((row) => ({
    unread: row.dataset.unread === 'true',
    badge: row.querySelector('.comms-unread-badge [aria-hidden="true"]')?.textContent ?? null,
    stage: row.querySelector('.comms-stage-pill')?.textContent.trim() ?? null,
    tone: row.querySelector('.comms-stage-pill')?.getAttribute('data-stage-tone') ?? null,
    topic: row.querySelector('.comms-topic-pill')?.textContent ?? null,
    arrow: Boolean(row.querySelector('.comms-queue-row-preview svg')),
    nameWeight: getComputedStyle(row.querySelector('.comms-queue-row-name')).fontWeight,
  }))

/**
 * The row as Respond.io's: Casey's two unread customer messages as a badge
 * with the row bold, her stage, her email's subject and the arrow of a
 * customer's message; Morgan's WhatsApp row read, a lead, with no subject pill
 * and no arrow on the team's own reply. Then a stage from the menu narrows the
 * list with its chip, and opening Casey's conversation clears her badge.
 */
const assertRows = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const fixture = createCommsFixtures()
  const { context, page } = await createPage(browser, fixture, 1440, 900)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await openInbox(page, adminUrl)
  const casey = await rowFacts(page, fixture.ids.conversation)
  assert(casey.unread && casey.badge === '2' && Number(casey.nameWeight) >= 700,
    `Casey's unread messages are not a badge on a bold row: ${JSON.stringify(casey)}`)
  assert(casey.stage === 'Customer' && casey.tone === 'success' && casey.topic === 'Launch checklist' && casey.arrow,
    `Casey's row does not show her stage, her subject and who wrote last: ${JSON.stringify(casey)}`)
  const morgan = await rowFacts(page, MORGAN)
  assert(!morgan.unread && morgan.badge === null && morgan.stage === 'Lead' && morgan.tone === 'info',
    `Morgan's read row is not a read lead: ${JSON.stringify(morgan)}`)
  assert(morgan.topic === null && !morgan.arrow,
    `A chat repeats its topic or arrows the team's own reply: ${JSON.stringify(morgan)}`)
  const badge = page.locator('.comms-unread-badge').first()
  assert(await badge.getAttribute('title') === '2 unread messages', 'the badge does not say what it counts')

  const menu = page.getByRole('navigation', { name: 'Clients', exact: true })
  const customers = menu.locator('a[href="/comms/inbox?view=all&stage=customer"]')
  await customers.waitFor()
  const queueText = (await customers.innerText()).replace(/\s+/gu, ' ').trim()
  assert(queueText.startsWith('Customer') && queueText.includes('1 open conversation'),
    `the Customer queue does not count its open conversation: ${queueText}`)
  await customers.click()
  await page.waitForURL((url) => url.searchParams.get('stage') === 'customer')
  await page.getByRole('list', { name: 'Active filters' }).getByText('Stage: Customer').waitFor()
  await page.waitForFunction(() => document.querySelectorAll('a.comms-queue-row').length === 1)
  assert(lastList(fixture).get('stage') === 'customer', `the stage did not reach the list: ${lastList(fixture)}`)
  assert(await customers.getAttribute('aria-current') === 'page', 'the chosen stage is not the current queue')
  await rest(page)
  await page.screenshot({ path: join(shots, 'inbox-rows-stage-1440.png') })
  await page.getByRole('button', { name: 'Remove filter: Stage: Customer' }).click()
  await page.waitForURL((url) => !url.searchParams.has('stage'))

  await caseyRow(page, fixture).click()
  await page.getByRole('textbox', { name: 'Reply' }).waitFor()
  await page.waitForFunction((id) => !document.querySelector(`a.comms-queue-row[href^="/comms/conversations/${id}"]`)
    ?.querySelector('.comms-unread-badge'), fixture.ids.conversation)
  assert(!(await rowFacts(page, fixture.ids.conversation)).unread, 'opening the conversation left it unread')
  assert(errors.length === 0, `Inbox row browser errors: ${errors.join('\n')}`)
  await context.close()
}

/** Settle hover and motion so a screenshot is the resting screen. */
const rest = async (page) => {
  await page.mouse.move(2, 2)
  await page.waitForTimeout(250)
}

const assertBehaviour = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const fixture = createCommsFixtures()
  const { context, page } = await createPage(browser, fixture, 1440, 900)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await openInbox(page, adminUrl)
  assert((await page.locator('.comms-queue-header').innerText()).replace(/\s+/gu, ' ').startsWith('Inbox · All'),
    'a wide queue does not name itself "Inbox · All"')
  // One control carries the state and the sort, as Respond.io's list does.
  const sort = page.getByRole('button', { name: /^Show: / })
  assert(await sort.getAttribute('aria-label') === 'Show: Open, sorted by Waiting longest',
    'a first visit is not Waiting longest')
  assert(lastList(fixture).get('sort') === 'waiting' && lastList(fixture).get('state') === 'open',
    `the default list asked for ${lastList(fixture)}`)
  assert((await sort.innerText()).includes('Waiting longest'), 'the list control does not say its order')
  await sort.click()
  await page.getByRole('menuitemradio', { name: 'Newest' }).click()
  await page.waitForFunction(() => document.querySelector('[aria-label^="Show: "]')?.getAttribute('aria-label')
    === 'Show: Open, sorted by Newest')
  await page.waitForFunction(() => document.querySelector('aside a[href^="/comms/conversations/"]')
    ?.textContent?.includes('Casey Morgan'))
  assert(lastList(fixture).get('sort') === 'newest', 'Newest did not reach the list request')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Show: Open, sorted by Newest' }).waitFor()
  assert(await page.evaluate((key) => localStorage.getItem(key), SORT_KEY) === '"newest"',
    'the sort is not stored under its one key')
  assert(lastList(fixture).get('sort') === 'newest', 'the remembered sort was not used after a reload')
  await page.evaluate((key) => localStorage.removeItem(key), SORT_KEY)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Show: Open, sorted by Waiting longest' }).waitFor()

  await page.getByRole('button', { name: /^Show: / }).click()
  await page.getByRole('menuitemradio', { name: 'All states' }).click()
  await page.waitForURL((url) => url.searchParams.get('state') === 'all')
  await page.getByRole('list', { name: 'Active filters' }).getByText('All states').waitFor()
  assert(!lastList(fixture).has('state'), 'All states still sent a state')
  await page.getByRole('button', { name: /^Show: / }).click()
  await page.getByRole('menuitemradio', { name: 'Open' }).click()
  await page.waitForURL((url) => !url.searchParams.has('state'))

  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('searchbox', { name: 'Search conversations' })
  assert(await search.evaluate((element) => element === document.activeElement), 'search did not take focus')
  await search.fill('Casey')
  await search.press('Enter')
  await page.waitForURL((url) => url.searchParams.get('search') === 'Casey')
  await page.getByRole('list', { name: 'Active filters' }).getByText('Search: Casey').waitFor()
  await search.press('Escape')
  await page.waitForURL((url) => !url.searchParams.has('search'))
  await page.getByRole('button', { name: 'Search', exact: true }).waitFor()

  await caseyRow(page, fixture).click()
  const resolve = page.getByRole('button', { name: 'Resolve', exact: true })
  await resolve.waitFor()
  assert(await resolve.getAttribute('aria-disabled') === 'true', 'Resolve is offered while a reply is owed')
  const reason = 'Reply to the customer or mark their message as not needing a reply first.'
  assert(await resolve.getAttribute('title') === reason, 'the disabled Resolve does not say why')
  // A person can still press it; `aria-disabled` keeps it in reach so it can say why.
  await resolve.click({ force: true })
  await page.getByRole('alert').filter({ hasText: reason }).waitFor()
  const bounds = await page.evaluate(() => {
    const bubble = [...document.querySelectorAll('.comms-bubble')].find((node) =>
      node.textContent?.includes('very-long-unbroken-path'))
    const column = bubble?.closest('.overflow-y-auto')
    return bubble && column ? { right: bubble.getBoundingClientRect().right,
      limit: column.getBoundingClientRect().right } : null
  })
  assert(bounds && bounds.right <= bounds.limit, `the long link leaves its bubble: ${JSON.stringify(bounds)}`)
  const more = page.getByRole('button', { name: 'Show more' })
  assert(await more.count() === 1, 'the fourteen-line message is not clamped')
  await more.click()
  await page.getByRole('button', { name: 'Show less' }).waitFor()
  for (const label of ['Delivery unknown', 'Not sent']) await page.getByText(label, { exact: true }).waitFor()
  assert(await page.locator('.comms-note').count() === 1, 'the internal note is not a note card')

  const reply = page.getByRole('textbox', { name: 'Reply' })
  await reply.fill('Hi Casey, /lau')
  await page.getByRole('button', { name: /Launch update/ }).waitFor()
  await reply.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.comms-reply-picker'))
  assert(await reply.inputValue() === 'Hi Casey, /lau', 'Escape did not leave the slash in the text')
  await reply.fill('')
  await reply.pressSequentially('Hi Casey, /lau')
  await page.getByRole('button', { name: /Launch update/ }).waitFor()
  await reply.press('Enter')
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="Reply"]')?.value
    === 'Hi Casey, We will share the launch date when it is confirmed.')
  await reply.fill('and/or')
  await page.waitForTimeout(300)
  assert(await page.locator('.comms-reply-picker').count() === 0, 'a slash inside a word opened saved replies')
  await reply.fill('')
  assert(errors.length === 0, `Inbox layout browser errors: ${errors.join('\n')}`)
  await page.screenshot({ path: join(shots, 'inbox-behaviour-1440.png') })
  await context.close()
}

const photograph = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  for (const { name: theme, theme: themeId } of THEMES) {
    for (const size of SIZES) {
      const fixture = createCommsFixtures()
      const { context, page } = await createPage(browser, fixture, size.width, size.height)
      await context.addInitScript((id) => localStorage.setItem('nessie.theme.choice', id), themeId)
      const tag = `${size.name}-${theme}`
      const shot = async (label) => {
        await rest(page)
        await page.screenshot({ path: join(shots, `inbox-${label}-${tag}.png`) })
      }
      await openInbox(page, adminUrl)
      await shot('list')
      const listOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth
        || [...document.querySelectorAll('.comms-queue-row')].some((row) => row.scrollWidth > row.clientWidth))
      assert(!listOverflow, `${tag} queue rows overflow`)
      await page.getByRole('button', { name: /^Show: / }).click()
      await page.getByRole('menuitemradio', { name: 'Waiting longest' }).waitFor()
      await page.waitForTimeout(250)
      await page.screenshot({ path: join(shots, `inbox-sort-menu-${tag}.png`) })
      await page.keyboard.press('Escape')
      await caseyRow(page, fixture).click()
      await page.getByRole('textbox', { name: 'Reply' }).waitFor()
      await page.getByText('very-long-unbroken-path', { exact: false }).first().waitFor()
      await shot('conversation')
      await page.getByRole('button', { name: /^Assignee: / }).click()
      await page.getByRole('menuitem', { name: 'Assign to me' }).waitFor()
      await page.waitForTimeout(250)
      await page.screenshot({ path: join(shots, `inbox-assignee-menu-${tag}.png`) })
      await page.keyboard.press('Escape')
      const reply = page.getByRole('textbox', { name: 'Reply' })
      await reply.click()
      await reply.pressSequentially('Hi Casey, /lau')
      await page.getByRole('button', { name: /Launch update/ }).waitFor()
      await page.waitForTimeout(300)
      await page.screenshot({ path: join(shots, `inbox-slash-picker-${tag}.png`) })
      await reply.press('Escape')
      await reply.fill('')
      await page.getByRole('tab', { name: 'Note', exact: true }).click()
      await page.getByRole('textbox', { name: 'Note', exact: true }).fill('Maya confirms the date on Friday.')
      await page.waitForTimeout(250)
      await page.screenshot({ path: join(shots, `inbox-note-mode-${tag}.png`) })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
      assert(!overflow, `${tag} conversation overflows horizontally`)
      await context.close()
    }
  }
}

/**
 * The queue at its narrowest: the resize edge's Home key takes it to its
 * minimum, and the header and rows still lay out on one line each.
 */
const narrowest = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const fixture = createCommsFixtures()
  const { context, page } = await createPage(browser, fixture, 1440, 900)
  await openInbox(page, adminUrl)
  await caseyRow(page, fixture).click()
  await page.getByRole('textbox', { name: 'Reply' }).waitFor()
  const edge = page.getByRole('separator', { name: 'Resize the conversation list' })
  await edge.focus()
  await page.keyboard.press('Home')
  const layout = await page.evaluate(() => {
    const queue = document.querySelector('aside:has(.comms-queue-row)')
    const header = queue?.firstElementChild
    const rows = [...(queue?.querySelectorAll('.comms-queue-row') ?? [])]
    return {
      width: Math.round(queue?.getBoundingClientRect().width ?? 0),
      headerHeight: Math.round(header?.getBoundingClientRect().height ?? 0),
      headerOverflows: header ? header.scrollWidth > header.clientWidth : true,
      rowOverflows: rows.some((row) => row.scrollWidth > row.clientWidth),
    }
  })
  // The header is two rows (44 + 36) and its border; neither row may scroll sideways at the floor.
  assert(layout.width === 260 && layout.headerHeight >= 80 && layout.headerHeight <= 82
    && !layout.headerOverflows && !layout.rowOverflows,
    `the narrowest queue does not lay out: ${JSON.stringify(layout)}`)
  await rest(page)
  await page.screenshot({ path: join(shots, 'inbox-conversation-queue-min-1440-light.png') })
  await context.close()
}

export const walkInboxLayout = async (input) => {
  await assertRows(input)
  await assertBehaviour(input)
  await narrowest(input)
  await photograph(input)
}

/** Resizable queue and menu icon checks belong to the shared Inbox layout evaluation. */
export const walkIpadInboxLayout = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  // An iPad in Safari, landscape: the queue is a drag-resizable column,
  // wider than the old fixed 260px, and every ordinary Clients menu row and
  // every conversation row carries its icon. A title row (Dashboard, Settings:
  // `tone: 'title'`) is an uppercase heading with no mark by design — see
  // docs/standards/design-system.md → "One sidebar menu". The component sets
  // that tone on the row's own wrapper, never on a list around it.
  const ipadFixture = createCommsFixtures()
  const ipad = await createPage(browser, ipadFixture, 1180, 820)
  const ipadErrors = []
  ipad.page.on('pageerror', (error) => ipadErrors.push(String(error)))
  await ipad.page.goto(`${adminUrl}/comms/inbox`, { waitUntil: 'domcontentloaded' })
  await ipad.page.getByText('Casey Morgan').first().waitFor()
  const menuRows = await ipad.page.getByRole('navigation', { name: 'Clients' }).locator('a').evaluateAll(
    (links) => links.map((link) => ({
      label: link.textContent?.trim(),
      title: link.closest('[data-menu-item="row"]')?.getAttribute('data-tone') === 'title',
      icon: Boolean(link.querySelector('svg')),
    })))
  const iconRows = menuRows.filter((row) => !row.title)
  const bareRows = iconRows.filter((row) => !row.icon)
  assert(iconRows.length >= 9 && bareRows.length === 0,
    `Clients menu rows without an icon (${iconRows.length} ordinary of ${menuRows.length}): ${JSON.stringify(bareRows)}`)
  // The customer tile is one svg; the conversation's channel mark is the other.
  const rowIcons = await ipad.page.locator('a[href^="/comms/conversations/"]').evaluateAll(
    (rows) => rows.map((row) => row.querySelectorAll('svg').length))
  assert(rowIcons.length > 0 && rowIcons.every((count) => count >= 2),
    `Inbox rows without a channel mark: ${JSON.stringify(rowIcons)}`)
  const queue = ipad.page.getByRole('separator', { name: 'Resize the conversation list' })
  const queueWidth = () => queue.evaluate((element) => element.parentElement?.getBoundingClientRect().width ?? 0)
  const firstWidth = await queueWidth()
  assert(firstWidth >= 330, `iPad queue opens only ${firstWidth}px wide`)
  await ipad.page.screenshot({ path: join(shots, 'inbox-ipad-1180.png'), fullPage: true })
  const handle = await queue.boundingBox()
  await ipad.page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await ipad.page.mouse.down()
  await ipad.page.mouse.move(handle.x + handle.width / 2 + 60, handle.y + handle.height / 2, { steps: 6 })
  await ipad.page.mouse.up()
  const widened = await queueWidth()
  assert(widened >= firstWidth + 50, `Dragging the queue edge moved it from ${firstWidth}px to ${widened}px`)
  const readerWidth = await ipad.page.getByText('Select a conversation').evaluate(
    (element) => element.getBoundingClientRect().width)
  assert(readerWidth >= 448, `A widened queue left the reader ${readerWidth}px`)
  await ipad.page.screenshot({ path: join(shots, 'inbox-ipad-1180-widened.png'), fullPage: true })
  await ipad.page.reload({ waitUntil: 'domcontentloaded' })
  await ipad.page.getByText('Casey Morgan').first().waitFor()
  const restored = await queueWidth()
  assert(Math.abs(restored - widened) <= 1, `The queue came back ${restored}px after being set to ${widened}px`)
  await ipad.page.keyboard.press('Tab')
  await queue.focus()
  await ipad.page.keyboard.press('Home')
  assert(Math.round(await queueWidth()) === 260, 'Home does not narrow the queue to its minimum')
  assert(ipadErrors.length === 0, `iPad browser errors: ${ipadErrors.join('\n')}`)
  await ipad.context.close()
}

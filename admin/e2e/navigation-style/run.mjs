// Navigation style, Classic or Tree, proved in the real admin.
//
//   pnpm --filter @nessie/admin test:e2e:navigation-style
//
// One personal choice — Appearance's Navigation style — decides where an
// agent's conversations and a documents hierarchy are listed: in the page
// (Classic) or in the menu on the left (Tree). This walks it through the
// screens a person meets it on, over the sidebar-menus fixture organisation
// (`../sidebar-menus/fixtures.mjs`), which answers the API and takes the
// preference back through `PATCH /api/auth/me/preferences` as an account would:
//
//   Appearance   the card is first, saves the moment the dropdown changes and
//                says so; someone who never chose is on Classic.
//   Tree         the CTO's row opens to what was said in the last two days
//                (six of twenty), Load more shows ten more in place and reaches
//                a second page only when it has to; the DM's page has no
//                conversations column and no Conversations section.
//   Classic      the same row is plain, the DM lists its conversations in its
//                own column (a tab on a phone), and the menu asks for none.
//                A group DM of people and one agent has no menu row that could
//                carry a tree, so it keeps its column in Tree too.
//   Documents    Tree opens the Tree view, Classic Columns, on the Documents
//                section and on a project's Docs tab; the view strip writes the
//                style back, and a first choice of Classic made there is
//                recorded rather than left looking like none. A document has a
//                Back over a Classic browser and none beside the tree.
//
// It needs the admin server and nothing else: no API, no database. Rules:
// docs/done/2026-09-29-navigation-style-preference.md.

import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT, VIEWPORTS } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

const SCREENSHOTS = resolve(REPO_ROOT, 'e2e/screenshots/navigation-style')
const only = process.env.NAV_STYLE_ONLY?.split(',').map((name) => name.trim()).filter(Boolean)
const dm = `/channels/${ids.ctoDm}`

/** The fixture's CTO: twenty conversations, six of them from the last hours. */
const RECENT = 6
const TOTAL = 20

/** What the account was told about the navigation style; other providers write their own keys. */
const stylePatches = (fixture) => fixture.patches.filter((body) => 'navigationStyle' in body)

const preferencesPatch = (response) => response.request().method() === 'PATCH'
  && new URL(response.url()).pathname === '/api/auth/me/preferences'

const openContext = async (browser, viewportName, fixture) => {
  const context = await browser.newContext({
    hasTouch: VIEWPORTS[viewportName].hasTouch,
    // The suite asserts against the source catalogue's words.
    locale: 'en-GB',
    viewport: VIEWPORTS[viewportName],
  })
  await context.addInitScript(([agentId]) => {
    window.localStorage.setItem('nessie.admin.token', 'navigation-style-fixture')
    // The CTO's conversations are open in the menu, as a reader left them.
    window.localStorage.setItem('nessie.sidebar.agent-conversations-expanded', JSON.stringify({ [agentId]: true }))
  }, [ids.cto])
  await context.route('**/api/**', fixture.respond)
  return context
}

const openPage = async (context) => {
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)))
  await page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => socket.onMessage(() => {}))
  return { errors, page }
}

const go = (page, path) => page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
const shot = (page, name) => page.screenshot({ path: resolve(SCREENSHOTS, `${name}.png`) })
const rows = (page) => page.getByTestId('agent-session-sidebar-row')

/**
 * A green dot is the agent's own "its local model is online"; no conversation
 * row wears one, a running one included (the fixture's first CTO conversation).
 */
const assertNoRowDot = async (page, testId) => {
  const dots = await page.locator(`[data-testid="${testId}"] [class*="--success"]`).count()
  assert.equal(dots, 0, `no ${testId} carries a dot`)
}
const rowCount = (page, count) => page.waitForFunction(
  (expected) => document.querySelectorAll('[data-testid="agent-session-sidebar-row"]').length === expected,
  count,
)

/** Runs a case in a page of its own, with the page's errors asserted empty. */
const scenario = async (browser, { fixture, name, viewport = 'desktop' }, body) => {
  if (only && !only.includes(name)) return
  const context = await openContext(browser, viewport, fixture)
  const { errors, page } = await openPage(context)
  try {
    await body({ fixture, page })
    assert.deepEqual(errors, [], `${name}: page errors`)
    console.log(`navigation style: ${name} (${viewport}) ok`)
  } catch (error) {
    await shot(page, `failure--${name}--${viewport}`).catch(() => {})
    throw error
  } finally {
    await context.close()
  }
}

const appearance = (browser, viewport) => scenario(browser, {
  // Never chosen: the account holds no navigation style.
  fixture: createSidebarMenuFixtures({ navigationStyle: null }),
  name: 'appearance',
  viewport,
}, async ({ fixture, page }) => {
  await go(page, '/settings/appearance')
  const card = page.getByTestId('navigation-style-panel')
  const select = page.getByTestId('navigation-style-select')
  await select.waitFor()
  assert.equal(await select.inputValue(), 'classic', 'someone who never chose is on Classic')
  const firstCard = await page.evaluate(() => document.querySelector('[data-testid="navigation-style-panel"]')
    ?.parentElement?.firstElementChild?.getAttribute('data-testid'))
  assert.equal(firstCard, 'navigation-style-panel', 'the card is first on the page, above the colours')
  assert.match(await card.innerText(), /columns/iu, 'Classic says what it does')
  assert.equal(stylePatches(fixture).length, 0, 'looking at the page chooses nothing')
  await shot(page, `appearance-classic-${viewport}`)

  // It saves the moment the dropdown changes, and says so.
  const saved = page.waitForResponse(preferencesPatch)
  await select.selectOption('tree')
  assert.equal((await saved).status(), 200)
  assert.deepEqual(stylePatches(fixture), [{ navigationStyle: 'tree' }], 'the change is the whole request')
  await page.getByTestId('navigation-style-saved').getByText('Saved.').waitFor()
  assert.equal(await select.inputValue(), 'tree')
  assert.match(await card.innerText(), /as a tree/iu, 'Tree says what it does')
  await shot(page, `appearance-tree-${viewport}`)

  // And back: Classic is a choice, recorded as one.
  const back = page.waitForResponse(preferencesPatch)
  await select.selectOption('classic')
  await back
  assert.deepEqual(stylePatches(fixture), [{ navigationStyle: 'tree' }, { navigationStyle: 'classic' }])
  assert.equal(fixture.preferences().navigationStyle, 'classic')

  // A reload reads it from the account.
  await go(page, '/settings/appearance')
  await select.waitFor()
  assert.equal(await select.inputValue(), 'classic', 'the choice is the account\'s')
})

/**
 * A write that is refused puts the dropdown back where the account still is and
 * says so. Two writes inside one round trip end on the last choice: the second
 * waits for the first, so the first's late answer cannot put the screen back on
 * the earlier one.
 */
const appearanceWrites = (browser) => scenario(browser, {
  fixture: createSidebarMenuFixtures({ navigationStyle: 'classic' }),
  name: 'appearance-writes',
}, async ({ fixture, page }) => {
  await go(page, '/settings/appearance')
  const select = page.getByTestId('navigation-style-select')
  await select.waitFor()

  fixture.failNextPatch()
  await select.selectOption('tree')
  await page.getByText('Couldn\'t save this choice. Try again.').waitFor()
  assert.equal(await select.inputValue(), 'classic', 'the dropdown is back where the account still is')
  assert.equal(fixture.preferences().navigationStyle, 'classic', 'and the account was not changed')
  await shot(page, 'appearance-save-failed-desktop')

  const lateAnswer = fixture.delayNextPatch(1500)
  await select.selectOption('tree')
  await select.selectOption('classic')
  await page.getByTestId('navigation-style-saved').getByText('Saved.').waitFor({ timeout: 20_000 })
  // The first write's answer is the last to land when nothing orders them, and
  // it is the account as that write left it: Tree.
  await lateAnswer
  await page.waitForTimeout(500)
  assert.equal(await select.inputValue(), 'classic', 'the screen ends on the last choice')
  assert.equal(fixture.preferences().navigationStyle, 'classic', 'and so does the account')
  assert.deepEqual(stylePatches(fixture).slice(-2), [{ navigationStyle: 'tree' }, { navigationStyle: 'classic' }],
    'the writes went in the order they were asked for')
})

const treeConversations = (browser) => scenario(browser, {
  fixture: createSidebarMenuFixtures({ navigationStyle: 'tree' }),
  name: 'tree-conversations',
}, async ({ fixture, page }) => {
  // Tall enough that the whole menu is on screen: the picture is of the tree.
  await page.setViewportSize({ height: 1500, width: VIEWPORTS.desktop.width })
  await go(page, dm)
  await rows(page).first().waitFor()
  await page.getByTestId('agent-conversation-load-more').waitFor()
  assert.equal(await rows(page).count(), RECENT,
    'the CTO row opens with what was said in the last two days: six of twenty')
  assert.ok(fixture.conversationQueries.some((query) => query.includes('limit=15')),
    'and is read a page of fifteen at a time')
  assert.equal(await page.getByTestId('agent-conversations-column').count(), 0, 'the page has no conversations column')
  assert.equal(await page.getByTestId('channel-tab-conversations').count(), 0, 'and no Conversations section')
  assert.equal(await page.getByTestId('agent-session-home').locator('form.admin-compose').count(), 1,
    'its home is a message box, with the list in the menu beside it')
  await assertNoRowDot(page, 'agent-session-sidebar-row')
  await shot(page, 'tree-dm-desktop')

  // Load more shows ten more than are shown, in place. Six and ten reach past
  // the fifteen loaded, so the second page is asked for by its cursor.
  const before = page.url()
  assert.ok(!fixture.conversationQueries.some((query) => query.includes('cursor=')), 'nothing more was asked for yet')
  await page.getByTestId('agent-conversation-load-more').click()
  await rowCount(page, RECENT + 10)
  assert.equal(page.url(), before, 'Load more stays on the page')
  assert.ok(fixture.conversationQueries.some((query) => query.includes('cursor=15')), 'the second page was asked for')
  await shot(page, 'tree-dm-loaded-desktop')

  // Ten more again cover all twenty, and there is nothing left to load.
  await page.getByTestId('agent-conversation-load-more').click()
  await rowCount(page, TOTAL)
  await page.getByTestId('agent-conversation-load-more').waitFor({ state: 'detached' })
  await shot(page, 'tree-dm-all-desktop')

  // Closing the row forgets what was revealed; opening it again starts from the window.
  await page.getByRole('button', { name: 'Collapse conversations with CTO' }).click()
  await rows(page).first().waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Expand conversations with CTO' }).click()
  await rowCount(page, RECENT)
  await page.getByTestId('agent-conversation-load-more').waitFor()
})

/**
 * On a phone the Channels list is the menu, so Tree's conversations sit under
 * the agent's row there, and the DM's page has no Conversations section.
 */
const treeConversationsPhone = (browser) => scenario(browser, {
  fixture: createSidebarMenuFixtures({ navigationStyle: 'tree' }),
  name: 'tree-conversations',
  viewport: 'phone',
}, async ({ page }) => {
  await go(page, '/channels')
  await rows(page).first().waitFor()
  await page.getByTestId('agent-conversation-load-more').waitFor()
  assert.equal(await rows(page).count(), RECENT, 'the phone\'s list opens with the same six')
  await shot(page, 'tree-channels-phone')
  await rows(page).first().click()
  await page.waitForURL(new RegExp(`${ids.ctoDm}/threads/[0-9a-f-]{36}$`, 'u'))
  assert.equal(await page.getByTestId('agent-conversations-tab').count(), 0, 'and its DM has no Conversations section')
})

const classicConversations = (browser, viewport) => scenario(browser, {
  fixture: createSidebarMenuFixtures({ navigationStyle: 'classic' }),
  name: 'classic-conversations',
  viewport,
}, async ({ fixture, page }) => {
  await go(page, dm)
  const home = page.getByTestId('agent-session-home')
  await home.waitFor()
  if (viewport === 'desktop') {
    await page.getByTestId('agent-conversations-column').waitFor()
    await page.waitForFunction(
      (count) => document.querySelectorAll('[data-testid="agent-conversation-column-row"]').length === count,
      TOTAL,
    )
    assert.equal(await home.locator('form.admin-compose').count(), 1, 'the home is a message box beside the column')
    await assertNoRowDot(page, 'agent-conversation-column-row')
    assert.equal(await page.getByTestId('channel-tab-conversations').count(), 0, 'and there is no section beside it')
  } else {
    // No room for a column: the list is the DM's first section.
    await page.getByTestId('agent-conversations-tab').waitFor()
    assert.equal(await page.getByTestId('agent-conversations-column').count(), 0, 'a phone has no column')
  }
  // The CTO's row in the menu is a plain row: nothing under it, nothing to open.
  assert.equal(await page.locator(`#sidebar-agent-sessions-${ids.cto}`).count(), 0, 'the menu lists no conversations')
  assert.equal(await rows(page).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Expand conversations with CTO' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Collapse conversations with CTO' }).count(), 0)
  assert.ok(fixture.conversationQueries.some((query) => query.includes('limit=30')), 'the DM asks for its own page of thirty')
  // The column's Ongoing read is also fifteen, but `bound=only`; the menu's chats would be `bound=exclude`.
  assert.ok(!fixture.conversationQueries.some((query) => query.includes('limit=15') && query.includes('bound=exclude')),
    'and the menu asks for none')
  await shot(page, `classic-dm-${viewport}`)
})

/**
 * A group DM of people and one agent has no agent row in the menu, so no tree
 * to hold its conversations: a Tree reader still finds them in the page.
 */
const groupDmKeepsColumn = (browser) => scenario(browser, {
  fixture: createSidebarMenuFixtures({ groupDmWithAgent: true, navigationStyle: 'tree' }),
  name: 'group-dm-column',
}, async ({ page }) => {
  await go(page, `/channels/${ids.agentGroupDm}`)
  await page.getByTestId('agent-conversations-column').waitFor()
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="agent-conversation-column-row"]').length === 3,
  )
  assert.doesNotMatch(await page.locator('body').innerText(), /in the menu/u,
    'and nothing points the reader at a tree that is not there')
  await shot(page, 'group-dm-tree-desktop')
})

/** The Finder's view control, as its header names it. */
const viewControl = (page, view) => page.locator('button:visible', { hasText: `View: ${view}` }).first()

/** The device's last classic view, in the cookie `lib/storage` names with its own prefix. */
const cookie = (value) => ({ name: 'nessie.admin.knowledgeViewMode', url: ADMIN_URL, value })

/** Where the Finder opens for a reader of this style with this device's last classic view. */
const opensIn = (browser, { name, path, remembered, style, view }) => scenario(browser, {
  fixture: createSidebarMenuFixtures({ navigationStyle: style }),
  name,
}, async ({ page }) => {
  if (remembered) await page.context().addCookies([cookie(remembered)])
  await go(page, path)
  await viewControl(page, view).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('view'), null, 'the default is not written into the address')
  await shot(page, name)
})

const documentsDefaults = async (browser) => {
  const docs = '/knowledge-base'
  const projectDocs = `/projects/${ids.delivery}/docs`
  // Tree opens Tree on the Documents section and on a project's Docs tab.
  await opensIn(browser, { name: 'documents-tree', path: docs, style: 'tree', view: 'Tree' })
  await opensIn(browser, { name: 'project-docs-tree', path: projectDocs, style: 'tree', view: 'Tree' })
  // Classic opens the classic view this device last used, never Tree.
  await opensIn(browser, { name: 'documents-classic', path: docs, style: 'classic', view: 'Columns' })
  await opensIn(browser, { name: 'project-docs-classic', path: projectDocs, style: 'classic', view: 'Columns' })
  await opensIn(browser, { name: 'documents-classic-list', path: docs, remembered: 'list', style: 'classic', view: 'List' })
  await opensIn(browser, { name: 'documents-classic-not-tree', path: docs, remembered: 'tree', style: 'classic', view: 'Columns' })
  await opensIn(browser, { name: 'documents-tree-over-list', path: docs, remembered: 'list', style: 'tree', view: 'Tree' })
  // Someone who never chose keeps what the device last used, as before.
  await opensIn(browser, { name: 'documents-never-chosen', path: docs, style: null, view: 'Columns' })
  await opensIn(browser, { name: 'documents-never-chosen-tree', path: docs, remembered: 'tree', style: null, view: 'Tree' })
}

/** The view strip is the navigation style too: what it chooses is what Appearance says. */
const documentsStrip = (browser) => scenario(browser, {
  fixture: createSidebarMenuFixtures({ navigationStyle: 'classic' }),
  name: 'documents-strip',
}, async ({ fixture, page }) => {
  const pick = async (from, to) => {
    await viewControl(page, from).click()
    await page.locator('[role="menuitem"], [role="menuitemradio"]', { hasText: new RegExp(`^${to}$`, 'u') }).first().click()
    await viewControl(page, to).waitFor()
  }
  await go(page, '/knowledge-base')
  await viewControl(page, 'Columns').waitFor()

  const tree = page.waitForResponse(preferencesPatch)
  await pick('Columns', 'Tree')
  await tree
  assert.deepEqual(stylePatches(fixture), [{ navigationStyle: 'tree' }], 'Tree on the strip is Tree in Appearance')
  assert.equal(new URL(page.url()).searchParams.get('view'), 'tree')

  const list = page.waitForResponse(preferencesPatch)
  await pick('Tree', 'List')
  await list
  assert.deepEqual(stylePatches(fixture), [{ navigationStyle: 'tree' }, { navigationStyle: 'classic' }],
    'List is Classic, and the choice is saved')
  assert.match(await page.evaluate(() => document.cookie), /nessie\.admin\.knowledgeViewMode=list/u,
    'the device remembers which classic view')

  // Between classic views the style does not change, so nothing is written.
  await pick('List', 'Columns')
  await page.waitForFunction(() => document.cookie.includes('nessie.admin.knowledgeViewMode=columns'))
  await page.waitForTimeout(500)
  assert.equal(stylePatches(fixture).length, 2, 'a change between classic views is not a change of style')

  // The next visit opens where it was left.
  await go(page, '/knowledge-base')
  await viewControl(page, 'Columns').waitFor()
})

/**
 * The workspace decides the Finder's view once and the document's Back with it:
 * a document opened over a Classic browser has a Back, one opened beside the
 * tree does not, because the hierarchy is already on screen.
 */
const documentBack = async (browser) => {
  const open = `/knowledge-base/spaces/${ids.myDocuments}?pageId=${ids.supplier}`
  const back = (page) => page.getByRole('button', { name: 'Back from Supplier agreement' })
  await scenario(browser, {
    fixture: createSidebarMenuFixtures({ navigationStyle: 'classic' }),
    name: 'document-back-classic',
  }, async ({ page }) => {
    await go(page, open)
    await page.locator('.kb-reader').waitFor()
    await back(page).first().waitFor()
    await shot(page, 'document-classic')
  })
  await scenario(browser, {
    fixture: createSidebarMenuFixtures({ navigationStyle: 'tree' }),
    name: 'document-back-tree',
  }, async ({ page }) => {
    await go(page, open)
    await page.locator('.kb-reader').waitFor()
    assert.equal(await back(page).count(), 0, 'beside the tree the document has no Back of its own')
    await shot(page, 'document-tree')
  })
}

/** Someone who never chose picks a classic view on the strip: that is their first choice, and it is recorded. */
const documentsFirstChoice = (browser) => scenario(browser, {
  fixture: createSidebarMenuFixtures({ navigationStyle: null }),
  name: 'documents-first-choice',
}, async ({ fixture, page }) => {
  await go(page, '/knowledge-base')
  await viewControl(page, 'Columns').waitFor()
  assert.equal(stylePatches(fixture).length, 0, 'opening the Finder chooses nothing')
  const saved = page.waitForResponse(preferencesPatch)
  await viewControl(page, 'Columns').click()
  await page.locator('[role="menuitem"], [role="menuitemradio"]', { hasText: /^List$/u }).first().click()
  await saved
  assert.deepEqual(stylePatches(fixture), [{ navigationStyle: 'classic' }], 'Classic is recorded as a choice')
})

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(SCREENSHOTS, { recursive: true })
  await appearance(browser, 'desktop')
  await appearance(browser, 'phone')
  await appearanceWrites(browser)
  await treeConversations(browser)
  await treeConversationsPhone(browser)
  await classicConversations(browser, 'desktop')
  await classicConversations(browser, 'phone')
  await groupDmKeepsColumn(browser)
  await documentsDefaults(browser)
  await documentsStrip(browser)
  await documentsFirstChoice(browser)
  await documentBack(browser)
} finally {
  await browser.close()
  await stopProcess(admin)
}

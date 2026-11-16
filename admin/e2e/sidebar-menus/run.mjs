// Every menu, photographed and listed, under a label.
//
//   SIDEBAR_MENUS_LABEL=before pnpm --filter @nessie/admin test:e2e:sidebar-menus
//   …change a menu…
//   SIDEBAR_MENUS_LABEL=after pnpm --filter @nessie/admin test:e2e:sidebar-menus
//   pnpm --filter @nessie/admin test:e2e:sidebar-menus:compare before after
//
// It draws Channels, Projects, Admin, Your settings, Clients and the Documents
// tree from one fixture organisation (`fixtures.mjs`) on a desktop, on a
// phone, and on a phone inside the native shell, and writes for each a
// picture of the menu alone and its outline (`outline.mjs`). Nothing is
// asserted about how a menu looks: that is what the comparison and a pair of
// eyes are for. What is asserted is that the fixture reached the menu, so a
// comparison is never between two empty lists, and that on a desktop every
// menu's column runs the shell's full height beside the rail. The Documents
// tree once stood between the Finder's header and its status strip instead.
//
// It needs the admin server and nothing else — no API, no database. It starts
// its own from this checkout and refuses one already on the port
// (NAV_E2E_ADMIN_PORT picks another): a server left behind by another suite or
// another worktree draws whatever it last compiled, which is not this code.

import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { conversationId, createSidebarMenuFixtures, ids } from './fixtures.mjs'
import { readOutline } from './outline.mjs'
import { labelDirectory } from './paths.mjs'

const label = process.env.SIDEBAR_MENUS_LABEL?.trim() || 'current'
const output = labelDirectory(label)
// A comma-separated list of state names, for working on one menu at a time.
const only = process.env.SIDEBAR_MENUS_ONLY?.split(',').map((name) => name.trim()).filter(Boolean)

const ASIDE = 'aside:has([data-phone-root-scroll])'
// The tree alone, not the pane that also holds the document beside it.
const TREE = '.knowledge-sidebar-tree-panel'

// Tall enough that a whole menu is on screen: the picture is of the menu, not
// of where it happened to be scrolled.
const VIEWPORTS = {
  desktop: { hasTouch: false, height: 1500, shell: false, width: 1280 },
  phone: { hasTouch: true, height: 1500, shell: false, width: 390 },
  'phone-shell': { hasTouch: true, height: 1500, shell: true, width: 390 },
}

// The Channels menu's sections as a reader who folded all four left them
// (`useStarredItems`): one cookie each, under the admin's prefix.
const FOLDED_SECTIONS = {
  channelsCollapsed: '1', dmCollapsed: '1', projectsCollapsed: '1', starredCollapsed: '1',
}

// Admin's homes as an owner reads them. Access keys went into Security and
// Client tools became Clients; Workflows, Phone numbers and Email addresses
// are homes of their own.
const ADMIN_HOMES = ['Agents', 'Workflows', 'Computers', 'Usage + Billing', 'Security',
  'Apps and connections', 'Profile', 'Appearance', 'People', 'AI models', 'Clients',
  'Phone numbers', 'Email addresses', 'Advanced']

const DESKTOP_STATES = [
  {
    name: 'channels-shared-channel',
    path: `/channels/${ids.announcements}`,
    holds: ['Threads', 'Watercooler', 'Delivery', 'General', 'Website', 'Exec', 'CTO',
      'March invoice review', 'Jakub Rafaj'],
  },
  {
    name: 'channels-project-channel',
    path: `/channels/${ids.designReview}`,
    holds: ['Delivery', 'Design review'],
  },
  {
    name: 'channels-agent-conversation',
    path: `/channels/${ids.ctoDm}/threads/${conversationId(ids.cto, 0)}`,
    holds: ['CTO', 'March invoice review'],
  },
  {
    // Folded, a section draws none of its rows, so its header says what is
    // waiting under it: Delivery's 8 (Design review's 3 messages with its 4
    // assigned tickets and 1 document), Exec's 2, the Designer's 1.
    name: 'channels-folded-sections',
    path: `/channels/${ids.announcements}`,
    cookies: FOLDED_SECTIONS,
    holds: ['Threads', 'Starred', 'Projects', 'Shared channels', 'Direct messages'],
    headerBadges: { 'Direct messages': ['1'], Projects: ['8'], 'Shared channels': ['2'], Starred: [] },
  },
  {
    name: 'projects-second-board',
    path: `/projects/${ids.delivery}/board?board=${ids.sprintBoard}`,
    holds: ['Research', 'Delivery', 'Sprint board', 'Website'],
  },
  { name: 'projects-directory', path: '/projects/directory', holds: ['Delivery', 'Website'] },
  {
    // In Tree view a project's Docs tab draws no tree: its documents are
    // rows under Docs, and the open folder shows what it holds.
    name: 'projects-docs-tree',
    path: `/projects/${ids.delivery}/docs?view=tree&pageId=${ids.apiSpec}`,
    holds: ['Delivery', 'Docs (1)', 'Specs', 'API spec', 'Runbook'],
  },
  {
    name: 'admin-people',
    path: '/admin/people',
    holds: ADMIN_HOMES,
  },
  { name: 'settings-profile', path: '/settings/profile', holds: ['Profile'] },
  {
    name: 'clients-inbox-mine',
    path: '/comms/inbox?view=mine',
    holds: ['Dashboard', 'Inbox', 'Mine', 'Billing', 'Sales line', 'Contacts'],
  },
  { name: 'clients-dashboard', path: '/comms/dashboard', holds: ['Dashboard', 'Inbox'] },
  {
    name: 'documents-root',
    path: '/knowledge-base?view=tree',
    root: TREE,
    holds: ['Latest', 'My Documents', 'Delivery', 'Handbook'],
  },
  {
    name: 'documents-nested-document',
    path: `/knowledge-base/spaces/${ids.myDocuments}?view=tree&pageId=${ids.supplier}`,
    root: TREE,
    holds: ['My Documents', 'Contracts', '2026', 'Supplier agreement'],
  },
]

// On a phone a section's menu is its root page. Documents has no tree there.
const PHONE_STATES = [
  { name: 'channels-root', path: '/channels', holds: ['Threads', 'Delivery', 'General', 'CTO'] },
  {
    name: 'channels-root-folded-sections',
    path: '/channels',
    cookies: FOLDED_SECTIONS,
    holds: ['Threads', 'Starred', 'Projects', 'Shared channels', 'Direct messages'],
    headerBadges: { 'Direct messages': ['1'], Projects: ['8'], 'Shared channels': ['2'], Starred: [] },
  },
  { name: 'projects-root', path: '/projects', holds: ['Delivery', 'Website'] },
  {
    name: 'admin-root',
    path: '/admin',
    holds: ADMIN_HOMES,
  },
  { name: 'settings-root', path: '/settings', holds: ['Profile'] },
  { name: 'clients-root', path: '/comms', holds: ['Dashboard', 'Inbox', 'Mine', 'Contacts'] },
]

const installShell = (context) => context.addInitScript(() => {
  window.__nessieNativeShell = { formFactor: 'phone', platform: 'ios' }
  window.ReactNativeWebView = { postMessage: () => {} }
})

const openContext = async (browser, name, fixture) => {
  const viewport = VIEWPORTS[name]
  const context = await browser.newContext({
    deviceScaleFactor: 2,
    hasTouch: viewport.hasTouch,
    // The suite asserts and compares against the source catalogue's words.
    locale: 'en-GB',
    viewport: { height: viewport.height, width: viewport.width },
  })
  await context.addInitScript(([agentId]) => {
    window.localStorage.setItem('nessie.admin.token', 'sidebar-menus-fixture')
    window.localStorage.setItem(
      'nessie.sidebar.agent-conversations-expanded',
      JSON.stringify({ [agentId]: true }),
    )
  }, [ids.cto])
  if (viewport.shell) await installShell(context)
  await context.route('**/api/**', fixture.respond)
  return context
}

/**
 * The outline once it holds what the fixture fed it and has stopped changing:
 * reads land one after another. Rows are matched by their whole names, since
 * a name that does not fit is drawn shortened.
 */
const settledOutline = async (page, menu, holds) => {
  let previous = ''
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const outline = await menu.evaluate(readOutline)
    const labels = new Set(outline.items.map((item) => item.label))
    const now = JSON.stringify(outline.items.map((item) => [item.label, item.depth, item.expanded]))
    if (now === previous && holds.every((label) => labels.has(label))) return outline
    previous = now
    await page.waitForTimeout(350)
  }
  throw new Error(
    `the menu never settled holding ${JSON.stringify(holds)}; it last read ${previous.slice(0, 1500)}`,
  )
}

/**
 * Runs in the page: the menu's column beside the shell that holds it, which
 * runs from under the top bar to the window floor. A column that stops short
 * at either end is a panel inside a page, not the section's menu.
 */
const readColumn = (node) => {
  const box = node.getBoundingClientRect()
  const shell = document.querySelector('.admin-shell')?.getBoundingClientRect()
  return {
    bottom: Math.round(box.bottom),
    shellBottom: shell ? Math.round(shell.bottom) : null,
    shellTop: shell ? Math.round(shell.top) : null,
    top: Math.round(box.top),
  }
}

const capture = async (context, viewportName, state, unanswered) => {
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)))
  // A render error the router's boundary catches is no page error: React
  // reports it on the console, and the screen says only "Something went wrong".
  const consoleErrors = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 600))
  })
  await page.routeWebSocket('**/api/activity*', (socket) => socket.onMessage(() => {}))
  try {
    if (state.cookies) {
      await context.addCookies(Object.entries(state.cookies).map(([name, value]) => ({
        name: `nessie.admin.${name}`, url: ADMIN_URL, value,
      })))
    }
    await page.goto(`${ADMIN_URL}${state.path}`, { waitUntil: 'domcontentloaded' })
    // The section's menu is the first such column on the page; a page may
    // hold columns of its own after it (the Clients queue).
    const menu = page.locator(`${state.root ?? ASIDE}:visible`).first()
    await menu.waitFor()
    const outline = await settledOutline(page, menu, state.holds)
    const directory = resolve(output, viewportName)
    await mkdir(directory, { recursive: true })
    await menu.screenshot({ path: resolve(directory, `${state.name}.png`) })
    // After the picture, so a menu that says the wrong thing is still on record.
    for (const [label, badges] of Object.entries(state.headerBadges ?? {})) {
      const header = outline.items.find((item) => item.kind === 'header' && item.label === label)
      if (JSON.stringify(header?.badges ?? null) !== JSON.stringify(badges)) {
        throw new Error(`the ${label} header says ${JSON.stringify(header?.badges ?? null)} is waiting, `
          + `not ${JSON.stringify(badges)}`)
      }
    }
    const column = viewportName === 'desktop' ? await menu.evaluate(readColumn) : null
    return { ...outline, column, errors, state: state.name, viewport: viewportName }
  } catch (error) {
    // What was on screen when the menu did not arrive, and what the page said.
    await mkdir(output, { recursive: true })
    const evidence = resolve(output, `failure--${viewportName}--${state.name}.png`)
    await page.screenshot({ path: evidence }).catch(() => {})
    throw new Error(
      `${viewportName}/${state.name} at ${page.url()}: ${error.message}\n`
        + `picture: ${evidence}\npage errors: ${JSON.stringify(errors)}\n`
        + `console errors: ${JSON.stringify(consoleErrors.slice(0, 8))}\n`
        + `reads answered with an empty list: ${JSON.stringify(unanswered())}`,
      { cause: error },
    )
  } finally {
    await page.close()
    // The next state draws the menu as nobody has touched it.
    if (state.cookies) await context.clearCookies()
  }
}

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const fixture = createSidebarMenuFixtures()
const captures = []
try {
  for (const viewportName of Object.keys(VIEWPORTS)) {
    const context = await openContext(browser, viewportName, fixture)
    try {
      const states = (viewportName === 'desktop' ? DESKTOP_STATES : PHONE_STATES)
        .filter((state) => !only || only.includes(state.name))
      for (const state of states) {
        const result = await capture(context, viewportName, state, fixture.unanswered)
        captures.push(result)
        console.log(
          `sidebar menus [${label}] ${viewportName}/${state.name}: `
            + `${result.items.length} entries, drawn by the ${result.drawnBy}`,
        )
      }
    } finally {
      await context.close()
    }
  }
  await writeFile(
    resolve(output, 'outline.json'),
    `${JSON.stringify({ label, captures, unanswered: fixture.unanswered() }, null, 2)}\n`,
  )
  const pageErrors = captures.flatMap((item) =>
    item.errors.map((error) => `${item.viewport}/${item.state}: ${error}`))
  if (pageErrors.length > 0) {
    console.log(`sidebar menus [${label}]: page errors beside the menu —`)
    for (const error of pageErrors) console.log(`  ${error}`)
  }
  console.log(`sidebar menus [${label}]: reads the fixture answered with an empty list —`)
  for (const path of fixture.unanswered()) console.log(`  ${path}`)
  console.log(`sidebar menus [${label}]: ${captures.length} menus written to ${output}`)
  const boxedIn = captures.filter(({ column }) => column
    && (column.top !== column.shellTop || column.bottom !== column.shellBottom))
  if (boxedIn.length > 0) {
    throw new Error(`a menu's column does not run the shell's full height: ${JSON.stringify(
      boxedIn.map(({ column, state }) => ({ state, ...column })),
    )}`)
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}

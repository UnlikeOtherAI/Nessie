import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The board's List view, rendered (docs/standards/ticket-types-and-epics.md
 * → "The List view"; the plan's delivery §7.4).
 *
 * A pure fixture over a stubbed ApiClient: the real `ProjectBoardTab` →
 * `BoardListView`, no database. At 1280 and 390 px it pins the tree — each
 * epic's tickets under it, in their stored sibling order, a ticket whose epic
 * the read left out under a muted context row — a fold remembered across a
 * reload, *Collapse all* and *Expand all*, a type filter opening every group
 * with the epics that hold matches as context rows, archived rows last in
 * their level, a scrum sprint's epics as context, the `+` on an epic opening
 * the create dialog with that epic preset, 44 px targets under a finger and
 * Tab walking chevron → row → `+`. Every state is screenshotted under
 * e2e/screenshots/board-list/.
 */

const SHOTS = resolve(REPO_ROOT, 'e2e/screenshots/board-list')
const shot = (name) => resolve(SHOTS, name)
const BOARD = 'b0000000-0000-4000-8000-000000000003'
const BUG = 'b2000000-0000-4000-8000-000000000001'
const id = (n) => `b3000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const PAYMENTS = id(1)
const ONBOARDING = id(9)
const REFUNDS = id(13)
const FOLDS_KEY = `nessie.board.${BOARD}.collapsed-epics`

const open = async (context, query) => {
  const page = await context.newPage()
  await page.goto(`${ADMIN_URL}/e2e/board-list/index.html?${query}`)
  await page.locator('[data-ready="true"]').waitFor()
  await page.locator('[data-board-list]').waitFor()
  return page
}

/** Screenshots wait for motion to finish: a mid-rotation chevron is not a state. */
const settled = async (page) => {
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'))
  await page.waitForTimeout(150)
}

/** The tree as drawn: each shown item, its depth and whether it is a context row. */
const drawn = (page) => page.locator('[data-board-list]').evaluate((list) => {
  const rows = []
  const walk = (ul, depth) => {
    if (ul.hidden) return
    for (const item of ul.children) {
      const row = item.querySelector(':scope > .board-list-row')
      rows.push({
        context: row.classList.contains('board-list-row-context'),
        depth,
        id: item.dataset.boardListItem,
        title: row.querySelector('.board-list-title').textContent,
      })
      const children = item.querySelector(':scope > .board-list-children')
      if (children) walk(children, depth + 1)
    }
  }
  walk(list.querySelector('.board-list-tree'), 0)
  return rows
})
const shape = async (page) => (await drawn(page)).map((row) => `${'  '.repeat(row.depth)}${row.title}${row.context ? ' *' : ''}`)

const item = (page, taskId) => page.locator(`[data-board-list-item="${taskId}"]`)
const rowOf = (page, taskId) => item(page, taskId).locator(':scope > .board-list-row')
const box = async (locator) => {
  const found = await locator.boundingBox()
  assert.ok(found, 'element is laid out')
  return found
}

const TREE = [
  'Search revamp',
  '  Index titles',
  '  Typo tolerance',
  'Onboarding',
  'Update the README',
  'Refunds *',
  '  Refund flow',
  'Payments revamp',
  '  Card form',
  '  Saved cards',
  '  Checkout crash on retry',
  'Login fails on Safari',
]

const proveTree = async (context, width) => {
  const page = await open(context, 'scenario=kanban&fresh=1')
  assert.deepEqual(await shape(page), TREE, 'each epic heads its tickets, in stored sibling order across columns')
  // The context row is muted and says why it is there.
  const refunds = rowOf(page, REFUNDS)
  const describedBy = await refunds.locator('[data-board-list-open]').getAttribute('aria-describedby')
  assert.equal(await page.locator(`[id="${describedBy}"]`).textContent(), 'Shown for the tickets under it')
  assert.equal(await rowOf(page, ONBOARDING).locator('[data-board-list-chevron]').count(), 0, 'an empty epic has no chevron')
  const progress = rowOf(page, PAYMENTS).locator('[data-epic-progress]')
  if (width >= 1280) {
    assert.equal((await progress.innerText()).trim(), '2/4')
    assert.equal(await progress.getAttribute('aria-label'), '2 of 4 tickets done')
  } else {
    assert.ok(!(await progress.isVisible()), 'a narrow list leaves the count to the dialog')
  }
  // A row opens its ticket.
  await rowOf(page, id(10)).locator('[data-board-list-open]').click()
  assert.deepEqual(await page.evaluate(() => window.boardList.opened), [id(10)])
  await settled(page)
  await page.screenshot({ path: shot(`01-tree-${width}.png`) })
  return page
}

const proveFolds = async (context, page, width) => {
  // A fold is remembered on this device, per board, across a reload.
  const chevron = rowOf(page, PAYMENTS).locator('[data-board-list-chevron]')
  assert.equal(await chevron.getAttribute('aria-label'), 'Collapse “Payments revamp”')
  await chevron.click()
  assert.equal(await chevron.getAttribute('aria-expanded'), 'false')
  assert.ok(!(await shape(page)).includes('  Card form'), 'its tickets are folded away')
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), FOLDS_KEY), JSON.stringify([PAYMENTS]))
  // Loaded again without `fresh`, which clears the store: what a reload keeps.
  await page.goto(`${ADMIN_URL}/e2e/board-list/index.html?scenario=kanban`)
  await page.locator('[data-board-list]').waitFor()
  const again = rowOf(page, PAYMENTS).locator('[data-board-list-chevron]')
  assert.equal(await again.getAttribute('aria-expanded'), 'false', 'the fold survived the reload')
  assert.equal(await again.getAttribute('aria-label'), 'Expand “Payments revamp”')
  await settled(page)
  await page.screenshot({ path: shot(`02-folded-after-reload-${width}.png`) })

  // Collapse all folds every epic that holds tickets, Expand all opens them.
  const foldAll = page.locator('[data-board-list-fold-all]')
  assert.equal((await foldAll.innerText()).trim(), 'Collapse all')
  await foldAll.click()
  assert.deepEqual(await shape(page), [
    'Search revamp', 'Onboarding', 'Update the README', 'Refunds *', 'Payments revamp', 'Login fails on Safari',
  ])
  assert.equal((await foldAll.innerText()).trim(), 'Expand all')
  await foldAll.click()
  assert.deepEqual(await shape(page), TREE)
  // Folded again for the filter proof: a filter opens it for the moment only.
  await rowOf(page, PAYMENTS).locator('[data-board-list-chevron]').click()
  await page.close()
}

const proveFilter = async (context, width) => {
  const page = await open(context, `scenario=kanban&type=${BUG}`)
  assert.deepEqual(await shape(page), [
    'Search revamp *',
    '  Typo tolerance',
    // A context row sorts after its column's own rows.
    'Login fails on Safari',
    'Payments revamp *',
    '  Checkout crash on retry',
  ], 'the epics holding bugs head them as context rows, open though one was folded')
  await settled(page)
  await page.screenshot({ path: shot(`03-filtered-${width}.png`) })
  await page.close()
  // Without the filter the remembered fold is back.
  const plain = await open(context, 'scenario=kanban')
  assert.equal(await rowOf(plain, PAYMENTS).locator('[data-board-list-chevron]').getAttribute('aria-expanded'), 'false')
  await plain.close()
}

const proveEmptyFilters = async (context) => {
  const page = await context.newPage()
  const load = (query) => page.goto(`${ADMIN_URL}/e2e/board-list/index.html?${query}`)
  const allTypes = page.getByRole('button', { name: 'Show all types', exact: true })
  const allPeople = page.getByRole('button', { name: 'Show all assignees', exact: true })
  const empty = page.locator('.admin-empty-state')
  for (const view of ['cards', 'list']) {
    await load(`scenario=untyped&view=${view}&type=${BUG}&assignee=unassigned`)
    await empty.getByText('No cards match both filters.', { exact: true }).waitFor()
    await allPeople.click()
    await empty.getByText('No cards of this type.', { exact: true }).waitFor()
    assert.doesNotMatch(await empty.innerText(), /assign/i)
    assert.equal(await allPeople.count(), 0)
    await allTypes.click()
    await page.getByText('First note', { exact: true }).waitFor()
    await page.getByText('Second note', { exact: true }).waitFor()
  }
  await load('scenario=untyped&assignee=me')
  await empty.getByText('No cards for this assignee.', { exact: true }).waitFor()
  assert.equal(await allTypes.count(), 0)
  await allPeople.click()
  await item(page, id(20)).waitFor()

  // The sprint has one unassigned feature and one assigned bug. Each filter matches on its own.
  for (const [clear, remaining] of [[allTypes, 2], [allPeople, 11]]) {
    await load(`scenario=scrum&type=${BUG}&assignee=unassigned`)
    await empty.getByText('No cards match both filters.', { exact: true }).waitFor()
    await clear.click()
    await item(page, id(remaining)).waitFor()
    assert.deepEqual((await drawn(page)).filter(row => !row.context).map(row => row.id), [id(remaining)])
  }
  await page.close()
}

const proveArchived = async (context, width) => {
  const page = await open(context, 'scenario=kanban&fresh=1&archived=shown')
  const tree = await shape(page)
  assert.deepEqual(tree.slice(tree.indexOf('Payments revamp'), tree.indexOf('Payments revamp') + 6), [
    'Payments revamp', '  Card form', '  Saved cards', '  Checkout crash on retry', '  Old receipts', 'Login fails on Safari',
  ], 'an archived ticket is last among its epic\'s')
  assert.equal(tree.at(-1), 'Retire the old importer', 'and last at the top level')
  const archivedRow = rowOf(page, id(5))
  assert.ok(await archivedRow.evaluate((row) => row.classList.contains('board-list-row-archived')))
  // Its status in a pill (drawn in capitals), where a live row names its column.
  assert.match(await archivedRow.locator('[data-board-list-open]').innerText(), /Old receipts\s+done/i, 'its status')
  await rowOf(page, id(14)).scrollIntoViewIfNeeded()
  await settled(page)
  await page.screenshot({ path: shot(`04-archived-${width}.png`) })
  await page.close()
}

const proveScrum = async (context, width) => {
  const page = await open(context, 'scenario=scrum&fresh=1')
  await page.getByText('Sprint 14').waitFor()
  assert.deepEqual(await shape(page), [
    'Search revamp *',
    '  Index titles',
    'Login fails on Safari',
    'Payments revamp *',
    '  Card form',
    '  Saved cards',
  ], 'the sprint\'s tickets under their epics, which are in no sprint, each epic in its own column\'s place')
  await settled(page)
  await page.screenshot({ path: shot(`05-scrum-${width}.png`) })
  await page.close()
}

const proveAddAndKeys = async (context, width) => {
  const page = await open(context, 'scenario=kanban&fresh=1')
  const onboarding = rowOf(page, ONBOARDING)
  const add = onboarding.locator('[data-board-list-add]')
  assert.equal(await add.getAttribute('aria-label'), 'Add a ticket to “Onboarding”')
  assert.equal(await rowOf(page, REFUNDS).locator('[data-board-list-add]').count(), 1, 'a context epic takes tickets too')

  if (width < 768) {
    // A finger gets 44 px rows and targets.
    for (const [label, locator] of [
      ['chevron', rowOf(page, PAYMENTS).locator('[data-board-list-chevron]')],
      ['row', rowOf(page, PAYMENTS).locator('[data-board-list-open]')],
      ['+', rowOf(page, PAYMENTS).locator('[data-board-list-add]')],
    ]) {
      const found = await box(locator)
      assert.ok(found.height >= 44, `the ${label} is 44 px tall (${found.height})`)
      if (label !== 'row') assert.ok(found.width >= 44, `the ${label} is 44 px wide (${found.width})`)
    }
  } else {
    // Tab walks an epic's row: chevron, then the row, then its +.
    await rowOf(page, PAYMENTS).locator('[data-board-list-chevron]').focus()
    const focused = () => page.evaluate(() => {
      const element = document.activeElement
      const itemId = element?.closest('[data-board-list-item]')?.dataset.boardListItem
      const role = element?.hasAttribute('data-board-list-chevron') ? 'chevron'
        : element?.hasAttribute('data-board-list-open') ? 'row'
          : element?.hasAttribute('data-board-list-add') ? '+' : element?.tagName
      return `${role}@${itemId}`
    })
    assert.equal(await focused(), `chevron@${PAYMENTS}`)
    await page.keyboard.press('Tab')
    assert.equal(await focused(), `row@${PAYMENTS}`)
    await page.keyboard.press('Tab')
    assert.equal(await focused(), `+@${PAYMENTS}`)
    assert.equal(
      await rowOf(page, PAYMENTS).locator('[data-board-list-add]').evaluate((node) => getComputedStyle(node).opacity),
      '1',
      'a focused + shows itself',
    )
    await onboarding.hover()
  }

  // The + opens the create dialog with the epic preset.
  await add.click()
  const create = page.getByRole('dialog', { name: 'New task' })
  await create.waitFor()
  await create.locator('[data-task-epic-field] [data-task-epic-value]').getByText('Onboarding').waitFor()
  await settled(page)
  await page.screenshot({ path: shot(`06-add-to-epic-${width}.png`) })
  await page.close()
}

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(SHOTS, { recursive: true })
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    const phone = width < 768
    const context = await browser.newContext({ hasTouch: phone, isMobile: phone, viewport: { height, width } })
    await context.route('**/api/**', (route) => route.fulfill({
      body: '{"error":{"message":"signed out"}}', contentType: 'application/json', status: 401,
    }))
    const page = await proveTree(context, width)
    await proveFolds(context, page, width)
    await proveFilter(context, width)
    await proveEmptyFilters(context)
    await proveArchived(context, width)
    await proveScrum(context, width)
    await proveAddAndKeys(context, width)
    await context.close()
  }
  console.log(`Board list proofs passed: ${SHOTS}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}

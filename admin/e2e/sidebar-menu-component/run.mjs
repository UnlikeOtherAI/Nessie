// The sidebar menu's own promises, measured, and its drawing of all six
// menus written where it can be set beside the real ones.
//
//   pnpm --filter @nessie/admin test:e2e:sidebar-menu-component
//   pnpm --filter @nessie/admin test:e2e:sidebar-menus:compare before preview --shared
//
// The component (`components/shared/sidebar-menu`) draws the models in
// `models.tsx` over the real stylesheet, on a desktop and in the phone shell.
// This run asserts what the plan promises of any menu it draws — the heights,
// where a label starts, the chevron's box and where it stands, that no control
// sits inside another, that each is reached by Tab, and how children that load
// later arrive — and saves each menu as the `preview` capture of
// `admin/e2e/sidebar-menus`, under the name of the state it mirrors. It needs
// no API or database.

import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { readOutline } from '../sidebar-menus/outline.mjs'
import { labelDirectory } from '../sidebar-menus/paths.mjs'

const output = labelDirectory('preview')
const round = (value) => Math.round(value * 10) / 10

// What the plan promises, in pixels. `column` is the menu's own left edge.
// `firstLabel` follows a chevron and its picture; `leafLabel` follows a
// picture drawn in the chevron's own column, by a row with nothing under it.
const EXPECTED = {
  desktop: {
    chevron: 22, chevronCentre: 27, first: 32, firstLabel: 72, leafLabel: 46, nested: 30, nestedLabel: 70,
    picture: 20, plainLabel: 14,
  },
  'phone-shell': { chevron: 32, first: 38, nested: 38, picture: 22 },
}

const measure = (page, state) => page.locator(`[data-menu-column="${state}"]`).evaluate((column) => {
  const left = column.getBoundingClientRect().left
  const box = (node) => {
    if (!node) return null
    const rect = node.getBoundingClientRect()
    return { centre: rect.left - left + rect.width / 2, height: rect.height, left: rect.left - left, width: rect.width }
  }
  const row = (label) => {
    const node = Array.from(column.querySelectorAll('[data-menu-item="row"]'))
      .find((candidate) => candidate.getAttribute('data-menu-label') === label)
    if (!node) return null
    return {
      chevron: box(node.querySelector('[data-menu-part="disclosure"]')),
      controls: node.querySelector('[aria-controls]')?.getAttribute('aria-controls') ?? null,
      current: node.querySelector('[aria-current]') !== null,
      label: box(node.querySelector('[data-menu-part="label"]')),
      picture: box(node.querySelector('.sidebar-menu-lead')),
      row: box(node),
      type: getComputedStyle(node.querySelector('[data-menu-part="link"]')).fontSize,
    }
  }
  return {
    controlled: Array.from(column.querySelectorAll('[aria-controls]'))
      .filter((node) => node.getAttribute('aria-expanded') === 'true')
      .map((node) => node.getAttribute('aria-controls'))
      .filter((id) => !document.getElementById(id)),
    nested: column.querySelectorAll('button button, button a, a button, a a').length,
    rows: Object.fromEntries([
      'Threads', 'Delivery', 'Design review', 'Announcements', 'Alex Example you', 'CTO',
      'March invoice review', 'Jakub Rafaj',
    ].map((label) => [label, row(label)])),
    scrollers: column.querySelectorAll('[data-phone-root-scroll]').length,
  }
})

const close = (actual, expected, what) =>
  assert.ok(Math.abs(actual - expected) <= 0.5, `${what}: ${round(actual)}px, expected ${expected}px`)

const assertChannels = async (page, viewport) => {
  const want = EXPECTED[viewport]
  const menu = page.locator('[data-menu-column="channels-project-channel"]')
  // The CTO's conversations load after the row is drawn.
  await menu.getByText('March invoice review', { exact: true }).waitFor()
  const found = await measure(page, 'channels-project-channel')

  assert.equal(found.nested, 0, 'a control sits inside another control')
  assert.equal(found.scrollers, 1, 'a menu has exactly one scroller')
  assert.deepEqual(found.controlled, [], 'an open chevron names an element that is not there')
  for (const [label, row] of Object.entries(found.rows)) assert.ok(row, `the row "${label}" did not draw`)

  const { rows } = found
  close(rows.Delivery.row.height, want.first, 'a first-level row')
  close(rows.Announcements.row.height, want.first, 'a first-level row with no chevron')
  close(rows['Alex Example you'].row.height, want.first, 'a Direct message')
  close(rows['Design review'].row.height, want.nested, 'a nested row')
  close(rows['March invoice review'].row.height, want.nested, 'a conversation')
  close(rows.Delivery.chevron.width, want.chevron, 'the chevron button')
  close(rows.Delivery.chevron.height, want.chevron, 'the chevron button')
  close(rows.CTO.chevron.centre, rows.Delivery.chevron.centre, "an agent's chevron beside a project's")
  close(rows.Delivery.picture.width, want.picture, 'a picture')
  close(rows.CTO.picture.left, rows.Delivery.picture.left, "an agent's picture beside a project's")
  // A row with nothing under it draws its mark where a sibling's chevron stands.
  const chevronCentre = rows.Delivery.chevron.centre
  close(rows['Alex Example you'].picture.centre, chevronCentre, "a person's picture in the chevron's place")
  close(rows.Announcements.picture.centre, chevronCentre, "a channel's mark in the chevron's place")
  assert.equal(
    await page.locator('[data-menu-column="channels-project-channel"] .sidebar-menu-disclosure-space').count(),
    0,
    'a row whose list carries marks leaves no empty chevron before its own',
  )
  assert.ok(
    rows.Delivery.picture.left - (rows.Delivery.chevron.left + rows.Delivery.chevron.width) >= 6,
    'the chevron button stands clear of the picture',
  )
  for (const label of Object.keys(rows)) assert.equal(rows[label].type, '14px', `${label} is set in 14px`)
  assert.equal(rows['Design review'].current, true, 'the current row says so')
  assert.equal(rows.Delivery.current, false, 'a row above the current one does not')

  if (viewport === 'desktop') {
    close(rows.Delivery.chevron.centre, want.chevronCentre, "the chevron's centre")
    close(rows.Delivery.label.left, want.firstLabel, 'a first-level label')
    close(rows.Announcements.label.left, want.leafLabel, 'a first-level label with no chevron')
    close(rows['Alex Example you'].label.left, want.leafLabel, "a Direct message's label")
    close(rows['Design review'].label.left, want.nestedLabel, 'a nested label')
    close(rows.Threads.label.left, want.plainLabel, 'a row under no header')
  }
}

const assertKeyboard = async (page) => {
  const menu = page.locator('[data-menu-column="channels-project-channel"]')
  const row = menu.locator('[data-menu-item="row"][data-menu-label="Delivery"]')
  await row.locator('[data-menu-part="disclosure"]').focus()
  const reached = []
  for (let step = 0; step < 4; step += 1) {
    reached.push(await page.evaluate(() => document.activeElement?.getAttribute('data-menu-part')))
    await page.keyboard.press('Tab')
  }
  assert.deepEqual(reached, ['disclosure', 'link', 'star', 'menu'], 'Tab walks a row\'s controls in order')

  await row.locator('[data-menu-part="disclosure"]').press('Enter')
  await menu.getByText('General', { exact: true }).waitFor({ state: 'detached' })
  await row.locator('[data-menu-part="disclosure"]').press('Enter')
  await menu.getByText('General', { exact: true }).waitFor()

  await row.locator('[data-menu-part="menu"]').click()
  const panel = page.getByRole('menu', { name: 'Actions for Delivery' })
  await panel.getByRole('menuitem', { name: 'Project settings' }).waitFor()
  await menu.locator('[data-menu-label="Website"] [data-menu-part="menu"]').click()
  await page.getByRole('menu', { name: 'Actions for Website' }).waitFor()
  await panel.waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached' })
}

const assertBranches = async (page) => {
  const menu = page.locator('[data-menu-column="channels-project-channel"]')
  const designer = menu.locator('[data-menu-item="row"][data-menu-label="Designer"]')
  await designer.locator('[data-menu-part="disclosure"]').click()
  const failure = menu.getByRole('alert')
  await failure.getByText('Conversations could not be loaded.').waitFor()
  await failure.getByRole('button', { name: 'Retry' }).click()
  await menu.locator('[data-menu-item="row"][data-menu-label="New conversation"]').nth(1).waitFor()
  await designer.locator('[data-menu-part="disclosure"]').click()
}

const capture = async (page, viewport) => {
  // A picture of the menus at rest: nothing hovered, nothing focused.
  await page.mouse.move(0, 0)
  await page.evaluate(() => document.activeElement?.blur?.())
  const captures = []
  const directory = resolve(output, viewport)
  await mkdir(directory, { recursive: true })
  for (const column of await page.locator('[data-menu-column]').all()) {
    const state = await column.getAttribute('data-menu-column')
    const menu = column.locator('[data-sidebar-menu]')
    const outline = await menu.evaluate(readOutline)
    assert.equal(outline.drawnBy, 'component', `${state} was not read as the component's`)
    assert.ok(outline.items.length > 0, `${state} drew nothing`)
    await column.screenshot({ path: resolve(directory, `${state}.png`) })
    captures.push({ ...outline, errors: [], state, viewport })
  }
  return captures
}

const admin = await startAdmin()
const browser = await launchBrowser()
const captures = []
try {
  for (const viewport of ['desktop', 'phone-shell']) {
    const shell = viewport === 'phone-shell'
    const context = await browser.newContext({
      deviceScaleFactor: 2,
      hasTouch: shell,
      viewport: { height: 1500, width: shell ? 2600 : 1800 },
    })
    if (shell) {
      await context.addInitScript(() => {
        window.__nessieNativeShell = { formFactor: 'phone', platform: 'ios' }
        window.ReactNativeWebView = { postMessage: () => {} }
      })
    }
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    await page.goto(`${ADMIN_URL}/e2e/sidebar-menu-component/index.html`)
    await page.locator('[data-sidebar-menu]').first().waitFor()

    await assertChannels(page, viewport)
    if (!shell) {
      await assertKeyboard(page)
      await assertBranches(page)
    }
    captures.push(...await capture(page, viewport))
    assert.deepEqual(errors, [], `the page reported errors on ${viewport}`)
    console.log(`sidebar menu component: ${viewport} holds what the plan promises`)
    await context.close()
  }
  await writeFile(
    resolve(output, 'outline.json'),
    `${JSON.stringify({ captures, label: 'preview', unanswered: [] }, null, 2)}\n`,
  )
  console.log(`sidebar menu component: ${captures.length} menus written to ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}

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
// A row with a picture or a mark keeps its chevron at the row's end
// (`chevronInset` from the row's right edge), so every first-level row starts
// its label at `firstLabel` whether or not it opens.
const EXPECTED = {
  desktop: {
    chevron: 22, chevronInset: 6, first: 32, firstLabel: 46, nested: 30, nestedLabel: 70,
    picture: 20, plainLabel: 14,
  },
  'phone-shell': { chevron: 32, chevronInset: 6, first: 38, nested: 38, picture: 22 },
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
  // Every first-level row draws its mark in one column, whether or not it opens.
  const markCentre = rows.Delivery.picture.centre
  close(rows['Alex Example you'].picture.centre, markCentre, "a person's picture beside a project's")
  close(rows.Announcements.picture.centre, markCentre, "a channel's mark beside a project's")
  assert.equal(
    await page.locator('[data-menu-column="channels-project-channel"] .sidebar-menu-disclosure-space').count(),
    0,
    'a row whose list carries marks leaves no empty chevron before its own',
  )
  // The chevron of a row with a mark stands after its label, at the row's end.
  for (const name of ['Delivery', 'CTO']) {
    const { chevron, label, row } = rows[name]
    assert.ok(chevron.left >= label.left + label.width, `${name}'s chevron stands after its label`)
    close(row.left + row.width - (chevron.left + chevron.width), want.chevronInset, `${name}'s chevron from the row's end`)
  }
  for (const label of Object.keys(rows)) assert.equal(rows[label].type, '14px', `${label} is set in 14px`)
  assert.equal(rows['Design review'].current, true, 'the current row says so')
  assert.equal(rows.Delivery.current, false, 'a row above the current one does not')

  if (viewport === 'desktop') {
    close(rows.Delivery.label.left, want.firstLabel, 'a first-level label')
    close(rows.Announcements.label.left, want.firstLabel, 'a first-level label with no chevron')
    close(rows['Alex Example you'].label.left, want.firstLabel, "a Direct message's label")
    close(rows['Design review'].label.left, want.nestedLabel, 'a nested label')
    close(rows.Threads.label.left, want.plainLabel, 'a row under no header')
  }
}

const assertStarred = async (page) => {
  for (const column of ['channels-project-channel', 'projects-second-board']) {
    const menu = page.locator(`[data-menu-column="${column}"]`)
    const starred = menu.locator('.sidebar-menu-group').filter({
      has: page.locator('[data-menu-item="header"][data-menu-label="Starred"]'),
    })
    assert.equal(await starred.locator('[data-menu-part="star"]').count(), 0,
      'Starred rows do not repeat the section’s star')
    for (const row of await starred.locator('[data-menu-item="row"]').all()) {
      await row.locator('[data-menu-part="menu"]').click()
      const panel = page.getByRole('menu')
      await panel.getByRole('menuitem', { name: /^(Remove star|Star)$/u }).click()
      await panel.waitFor({ state: 'detached' })
    }
  }
}

const assertKeyboard = async (page) => {
  const menu = page.locator('[data-menu-column="channels-project-channel"]')
  const row = menu.locator('[data-menu-item="row"][data-menu-label="Delivery"]')
  // A row with a mark keeps its chevron at the row's end, so it is the last
  // control Tab reaches.
  await row.locator('[data-menu-part="link"]').focus()
  const reached = []
  for (let step = 0; step < 4; step += 1) {
    reached.push(await page.evaluate(() => document.activeElement?.getAttribute('data-menu-part')))
    await page.keyboard.press('Tab')
  }
  assert.deepEqual(reached, ['link', 'star', 'menu', 'disclosure'], 'Tab walks a row\'s controls in order')

  await row.locator('[data-menu-part="disclosure"]').press('Enter')
  await menu.getByText('General', { exact: true }).waitFor({ state: 'detached' })
  await row.locator('[data-menu-part="disclosure"]').press('Enter')
  await menu.getByText('General', { exact: true }).waitFor()

  await row.locator('[data-menu-part="menu"]').click()
  const panel = page.getByRole('menu', { name: 'Actions for Delivery' })
  await panel.getByRole('menuitem', { name: 'Project settings' }).waitFor()
  const websiteMenu = menu.locator('[data-menu-label="Website"] [data-menu-part="menu"]')
  // The shared popover consumes an outside press. Only a fresh press activates the next row.
  await websiteMenu.click()
  await panel.waitFor({ state: 'detached' })
  assert.equal(await websiteMenu.getAttribute('aria-expanded'), 'false')
  await websiteMenu.click()
  await page.getByRole('menu', { name: 'Actions for Website' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached' })
}

// A list under a chevron opens and closes by its height, frame by frame, and
// settles unclipped where it started.
const assertCollapse = async (page) => {
  const scope = '[data-menu-column="channels-project-channel"] [data-menu-label="Delivery"]'
  const listState = () => page.evaluate((selector) => {
    const list = document.querySelector(selector)?.closest('.sidebar-menu-node')
      ?.querySelector(':scope > .sidebar-menu-collapse')
    return list && {
      height: list.getBoundingClientRect().height,
      inert: list.inert,
      overflow: getComputedStyle(list.firstElementChild).overflow,
      phase: list.dataset.phase,
      rows: list.querySelectorAll('[data-menu-item="row"]').length,
    }
  }, scope)
  const sampleWhile = async (press) => {
    await page.evaluate((selector) => {
      window.__collapseSamples = []
      window.__collapseSampling = true
      const tick = () => {
        const list = document.querySelector(selector)?.closest('.sidebar-menu-node')
          ?.querySelector(':scope > .sidebar-menu-collapse')
        window.__collapseSamples.push(list
          ? {
            height: list.getBoundingClientRect().height,
            inert: list.inert,
            overflow: getComputedStyle(list.firstElementChild).overflow,
            rows: list.querySelectorAll('[data-menu-item="row"]').length,
          }
          : null)
        if (window.__collapseSampling) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }, scope)
    await press()
    await page.waitForTimeout(700)
    return page.evaluate(() => {
      window.__collapseSampling = false
      return window.__collapseSamples
    })
  }

  const toggle = page.locator(scope).locator('[data-menu-part="disclosure"]')
  const rest = await listState()
  assert.equal(rest.phase, 'open', 'an open list is at rest')
  assert.equal(rest.overflow, 'visible', 'a list at rest is not clipped, so a focus ring is not cut off')

  const closing = await sampleWhile(() => toggle.click())
  const falling = closing.filter((sample) => sample && sample.height > 1 && sample.height < rest.height - 1)
  assert.ok(falling.length >= 3, `closing passes through heights between open and shut (${falling.length} frames)`)
  assert.ok(falling.every((sample) => sample.inert && sample.overflow === 'hidden' && sample.rows > 0),
    'a list on its way out is inert, clipped, and still holds its rows')
  assert.equal(closing.at(-1), null, 'a closed list is gone')

  const opening = await sampleWhile(() => toggle.click())
  const rising = opening.filter((sample) => sample && sample.height > 1 && sample.height < rest.height - 1)
  assert.ok(rising.length >= 3, `opening passes through heights between shut and open (${rising.length} frames)`)
  const settled = await listState()
  assert.equal(settled.phase, 'open')
  assert.equal(settled.overflow, 'visible')
  assert.ok(Math.abs(settled.height - rest.height) <= 1, 'an opened list comes back to its own height')

  // Two quick presses must not leave it half shut.
  await toggle.click()
  await toggle.click()
  await page.waitForTimeout(500)
  const again = await listState()
  assert.equal(again.phase, 'open', 'two quick presses leave the list open')
  assert.ok(Math.abs(again.height - rest.height) <= 1, 'and at its own height')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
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
    await assertStarred(page)
    if (!shell) {
      await assertKeyboard(page)
      await assertCollapse(page)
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

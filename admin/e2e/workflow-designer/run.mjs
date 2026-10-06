import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The workflow designer's canvas, in the real page over a stubbed API
 * (docs/standards/workflow-designer.md).
 *
 * What a settled screenshot alone cannot show, asserted here:
 * - a saved workflow opens fitted into view, every step on screen, and a
 *   sequence an agent wrote with no canvas data opens as a left-to-right
 *   chain with its trigger first;
 * - the wheel pans, Shift + wheel pans sideways, Ctrl + wheel zooms around
 *   the pointer and stops at 200% and 40%, two fingers pinch, a drag on the
 *   background pans without touching the selection, and the keyboard has
 *   `-`, `0` and `1`;
 * - the zoom cluster's four controls do what they say, and are 44 px under
 *   a finger;
 * - a step dragged at 50% moves twice the pointer's distance in world
 *   units, and that position is what the next autosave writes;
 * - a click on a step opens its settings beside the canvas, a click on the
 *   background closes them, and on a phone a tap opens them in a sheet;
 * - Add step — from the header and from the empty canvas — places the chosen
 *   step in the middle of the view and selects it;
 * - Delete asks first, then removes the step with its connections, and the
 *   autosave that follows carries the shorter chain.
 *
 * At 1280 and 390 px. Pure fixture: no API, no database.
 */

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/workflow-designer')
const shots = []
const shoot = async (page, name) => {
  const path = resolve(screenshots, `${name}.png`)
  await page.screenshot({ path })
  shots.push(path)
}

const readViewport = (page) =>
  page.evaluate(() => {
    const world = document.querySelector('[data-testid="workflow-canvas-world"]')
    const match = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(world?.style.transform ?? '')
    return match ? { x: Number(match[1]), y: Number(match[2]), zoom: Number(match[3]) } : null
  })

// The transform string carries rounded numbers, so positions are compared within a hundredth.
const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 0.01, `${message}: ${actual} vs ${expected}`)

const readZoomLabel = async (page) => (await page.getByTestId('workflow-zoom-level').textContent())?.trim()

const nodeBoxes = async (page) => {
  const nodes = page.locator('[data-workflow-node-id]:not([data-workflow-handle-kind])')
  const count = await nodes.count()
  const boxes = []
  for (let index = 0; index < count; index += 1) boxes.push(await nodes.nth(index).boundingBox())
  return boxes
}

const nodePositions = (page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('[data-workflow-node-id]:not([data-workflow-handle-kind])')].map((node) => [
        node.getAttribute('data-workflow-node-id'),
        { x: Number.parseFloat(node.style.left), y: Number.parseFloat(node.style.top) },
      ]),
    ),
  )

const allInside = (boxes, canvas) =>
  boxes.every(
    (box) =>
      box
      && box.x >= canvas.x - 0.5
      && box.y >= canvas.y - 0.5
      && box.x + box.width <= canvas.x + canvas.width + 0.5
      && box.y + box.height <= canvas.y + canvas.height + 0.5,
  )

const waitForWrites = (page, predicate) =>
  page.waitForFunction(
    (source) => {
      const test = new Function('writes', `return (${source})(writes)`)
      return test(window.__workflowDesignerFixture.writes)
    },
    predicate.toString(),
    { timeout: 10_000 },
  )

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })

  const desktop = await browser.newContext({ viewport: { height: 800, width: 1280 } })
  // A cold Vite transforms the fixture's whole module graph on first load.
  desktop.setDefaultNavigationTimeout(300_000)
  const open = async (context, scenario, expectedNodes) => {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${ADMIN_URL}/e2e/workflow-designer/index.html?scenario=${scenario}`)
    await page.getByTestId('workflow-canvas').waitFor({ timeout: 300_000 })
    if (expectedNodes > 0) {
      await page.waitForFunction(
        (count) => document.querySelectorAll('[data-workflow-node-id]:not([data-workflow-handle-kind])').length === count,
        expectedNodes,
      )
      // The first steps to appear are fitted into view.
      await page.waitForFunction(() => {
        const world = document.querySelector('[data-testid="workflow-canvas-world"]')
        return world && world.style.transform !== 'translate(0px, 0px) scale(1)'
      })
    }
    return { errors, page }
  }

  // A saved workflow, about 1,400 world units wide, opens fitted into view.
  {
    const { errors, page } = await open(desktop, 'saved', 5)
    const canvas = await page.getByTestId('workflow-canvas').boundingBox()
    assert.ok(allInside(await nodeBoxes(page), canvas), 'every step is on screen after opening')
    const fitted = await readViewport(page)
    assert.ok(fitted.zoom < 1 && fitted.zoom >= 0.4, `fit shrank the view to ${fitted.zoom}`)
    assert.equal(await page.getByTestId('workflow-step-settings').count(), 0, 'nothing is selected on open')
    await shoot(page, 'desktop-saved')

    // The wheel pans; Shift + wheel pans sideways.
    const center = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 }
    await page.mouse.move(center.x, center.y)
    await page.mouse.wheel(0, 120)
    let viewport = await readViewport(page)
    near(viewport.y, fitted.y - 120, 'a wheel notch pans up by its distance')
    near(viewport.x, fitted.x, 'a vertical wheel leaves x alone')
    await page.keyboard.down('Shift')
    await page.mouse.wheel(0, 80)
    await page.keyboard.up('Shift')
    viewport = await readViewport(page)
    near(viewport.x, fitted.x - 80, 'Shift + wheel pans sideways')

    // Ctrl + wheel zooms around the pointer, and stops at the ends.
    const anchor = { x: canvas.x + 300, y: canvas.y + 200 }
    await page.mouse.move(anchor.x, anchor.y)
    const before = await readViewport(page)
    const worldUnderPointer = { x: (300 - before.x) / before.zoom, y: (200 - before.y) / before.zoom }
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, -100)
    await page.keyboard.up('Control')
    viewport = await readViewport(page)
    // Chromium serialises the transform to six significant digits.
    near(viewport.zoom, before.zoom * 1.25, 'one notch zooms in by one step')
    const stillUnderPointer = { x: (300 - viewport.x) / viewport.zoom, y: (200 - viewport.y) / viewport.zoom }
    assert.ok(Math.abs(stillUnderPointer.x - worldUnderPointer.x) < 0.5, 'the point under the pointer stays put')
    assert.ok(Math.abs(stillUnderPointer.y - worldUnderPointer.y) < 0.5)
    await page.keyboard.down('Control')
    for (let notch = 0; notch < 12; notch += 1) await page.mouse.wheel(0, -100)
    await page.keyboard.up('Control')
    assert.equal(await readZoomLabel(page), '200%', 'zooming in stops at 200%')
    await shoot(page, 'desktop-saved-zoomed-in')
    await page.keyboard.down('Control')
    for (let notch = 0; notch < 20; notch += 1) await page.mouse.wheel(0, 100)
    await page.keyboard.up('Control')
    assert.equal(await readZoomLabel(page), '40%', 'zooming out stops at 40%')

    // The cluster: fit, then 100%, then one step either way.
    await page.getByRole('button', { name: 'Show every step' }).click()
    assert.ok(allInside(await nodeBoxes(page), canvas), 'fit shows every step again')
    await page.getByTestId('workflow-zoom-level').click()
    assert.equal(await readZoomLabel(page), '100%', 'the level button goes back to 100%')
    await page.getByRole('button', { name: 'Zoom in' }).click()
    assert.equal(await readZoomLabel(page), '125%')
    await page.getByRole('button', { name: 'Zoom out' }).click()
    await page.getByRole('button', { name: 'Zoom out' }).click()
    assert.equal(await readZoomLabel(page), '80%')

    // The keyboard, while the canvas has focus.
    await page.getByTestId('workflow-canvas').focus()
    await page.keyboard.press('-')
    assert.equal(await readZoomLabel(page), '64%')
    await page.keyboard.press('0')
    assert.equal(await readZoomLabel(page), '100%')
    await page.keyboard.press('1')
    assert.ok(allInside(await nodeBoxes(page), canvas), '`1` fits')

    // Two fingers on the background pinch.
    await page.getByTestId('workflow-zoom-level').click()
    await page.evaluate(() => {
      const target = document.querySelector('[data-testid="workflow-canvas"]')
      const rect = target.getBoundingClientRect()
      const cx = rect.left + rect.width / 2
      const cy = rect.top + rect.height / 2
      const fire = (type, pointerId, x, y) =>
        target.dispatchEvent(new PointerEvent(type, {
          bubbles: true, button: type === 'pointerdown' ? 0 : -1, buttons: type === 'pointerup' ? 0 : 1,
          cancelable: true, clientX: x, clientY: y, isPrimary: pointerId === 1, pointerId, pointerType: 'touch',
        }))
      fire('pointerdown', 1, cx - 50, cy)
      fire('pointerdown', 2, cx + 50, cy)
      for (let step = 1; step <= 5; step += 1) {
        fire('pointermove', 1, cx - 50 - step * 10, cy)
        fire('pointermove', 2, cx + 50 + step * 10, cy)
      }
      fire('pointerup', 1, cx - 100, cy)
      fire('pointerup', 2, cx + 100, cy)
    })
    assert.equal(await readZoomLabel(page), '200%', 'spreading two fingers to twice the distance doubles the zoom')
    assert.equal(await page.getByTestId('workflow-step-settings').count(), 0, 'a pinch selects nothing')

    // A drag on the background pans and leaves the selection alone.
    await page.getByTestId('workflow-zoom-level').click()
    await page.getByRole('button', { name: 'Show every step' }).click()
    const start = await readViewport(page)
    await page.mouse.move(canvas.x + 200, canvas.y + 100)
    await page.mouse.down()
    await page.mouse.move(canvas.x + 260, canvas.y + 140, { steps: 4 })
    await page.mouse.up()
    viewport = await readViewport(page)
    near(viewport.x, start.x + 60, 'dragging the background pans')
    near(viewport.y, start.y + 40, 'dragging the background pans down too')
    assert.equal(await page.getByTestId('workflow-step-settings').count(), 0, 'a drag opens nothing')

    // A click on a step opens its settings; a click on the background closes them.
    await page.getByRole('button', { name: 'Show every step' }).click()
    const fetchNode = page.locator('[data-workflow-node-id="fetch"]:not([data-workflow-handle-kind])')
    await fetchNode.locator('[data-workflow-node-card]').click()
    const settings = page.getByTestId('workflow-step-settings')
    await settings.waitFor()
    assert.equal(await settings.getByLabel('Name').inputValue(), 'Fetch releases page')
    assert.equal(await settings.getByText('Step settings', { exact: true }).count(), 1)
    await shoot(page, 'desktop-saved-selected')
    const canvasNow = await page.getByTestId('workflow-canvas').boundingBox()
    assert.ok(canvasNow.width < canvas.width, 'the settings take their width from the canvas')
    await page.mouse.click(canvasNow.x + 40, canvasNow.y + canvasNow.height - 120)
    await settings.waitFor({ state: 'hidden' })

    // A step dragged at 50% moves twice the pointer's distance in world units.
    await page.getByTestId('workflow-zoom-level').click()
    await page.getByRole('button', { name: 'Zoom out' }).click()
    await page.getByRole('button', { name: 'Zoom out' }).click()
    await page.getByRole('button', { name: 'Zoom out' }).click()
    assert.equal(await readZoomLabel(page), '51%')
    const positionsBefore = await nodePositions(page)
    const changedNode = page.locator('[data-workflow-node-id="changed"]:not([data-workflow-handle-kind])')
    const changedBox = await changedNode.boundingBox()
    await page.mouse.move(changedBox.x + changedBox.width / 2, changedBox.y + changedBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(
      changedBox.x + changedBox.width / 2 + 102,
      changedBox.y + changedBox.height / 2 + 51,
      { steps: 6 },
    )
    await page.mouse.up()
    const positionsAfter = await nodePositions(page)
    const zoom = (await readViewport(page)).zoom
    assert.equal(
      positionsAfter.changed.x,
      Math.round(positionsBefore.changed.x + 102 / zoom),
      'moved 102 px → 102 / zoom world units',
    )
    assert.equal(positionsAfter.changed.y, Math.round(positionsBefore.changed.y + 51 / zoom))
    assert.equal(positionsAfter.fetch.x, positionsBefore.fetch.x, 'only the dragged step moved')

    // Delete asks first; the last step goes with its connection, and autosave writes the shorter chain.
    const tellNode = page.locator('[data-workflow-node-id="tell"]:not([data-workflow-handle-kind])')
    await tellNode.locator('[data-workflow-node-card]').click()
    await settings.waitFor()
    await page.keyboard.press('Delete')
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Remove “Tell #platform”?').waitFor()
    await shoot(page, 'desktop-saved-remove')
    await dialog.getByRole('button', { name: 'Remove step' }).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-workflow-node-id]:not([data-workflow-handle-kind])').length === 4)
    assert.equal(await page.locator('[data-workflow-connection]').count(), 3, 'its connection went with it')
    await settings.waitFor({ state: 'hidden' })
    await waitForWrites(page, (writes) => writes.some((write) => write.method === 'PUT' && write.body.graph.steps.length === 3))
    const saved = await page.evaluate(
      () => window.__workflowDesignerFixture.writes.filter((write) => write.method === 'PUT').at(-1).body,
    )
    assert.deepEqual(saved.graph.steps.map((step) => step.id), ['fetch', 'pick', 'changed'])
    const savedChanged = saved.graph.steps[2].input.workflowDesigner.position
    assert.deepEqual(
      savedChanged,
      { x: positionsAfter.changed.x, y: positionsAfter.changed.y },
      'the dragged position is what was saved',
    )
    assert.deepEqual(saved.triggers[0].targetNodeIds, ['fetch'])

    // Add step from the header lands in the middle of the view, selected. The
    // middle is the canvas's at the moment of adding, before the settings open
    // beside it; successive additions step 28 units apart, so "the middle" is
    // within that stepping of the exact centre.
    const canvasBefore = await page.getByTestId('workflow-canvas').boundingBox()
    await page.getByRole('button', { name: 'Add step' }).click()
    await page.getByRole('menuitem', { name: /Fetch a web page/ }).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-workflow-node-id]:not([data-workflow-handle-kind])').length === 5)
    await settings.waitFor()
    assert.equal(await settings.getByLabel('Name').inputValue(), 'Fetch a web page')
    const added = Object.entries(await nodePositions(page)).find(([id]) => !['start', 'fetch', 'pick', 'changed'].includes(id))
    const view = await readViewport(page)
    const centerWorld = {
      x: (canvasBefore.width / 2 - view.x) / view.zoom,
      y: (canvasBefore.height / 2 - view.y) / view.zoom,
    }
    const offset = { x: added[1].x + 104 - centerWorld.x, y: added[1].y + 28 - centerWorld.y }
    assert.ok(offset.x >= -1 && offset.x <= 5 * 28 + 1, `the new step is at the middle of the view, stepped: ${offset.x}`)
    assert.ok(Math.abs(offset.x - offset.y) < 1, 'stepped equally on both axes')
    assert.deepEqual(errors, [])
    await page.close()
  }

  // Nine steps across 2,600 world units fit at well under 1:1.
  {
    const { errors, page } = await open(desktop, 'wide', 9)
    const canvas = await page.getByTestId('workflow-canvas').boundingBox()
    assert.ok(allInside(await nodeBoxes(page), canvas), 'all nine steps are on screen')
    const viewport = await readViewport(page)
    assert.ok(viewport.zoom < 0.6, `the wide workflow fits at ${viewport.zoom}`)
    await shoot(page, 'desktop-wide')
    assert.deepEqual(errors, [])
    await page.close()
  }

  // A sequence an agent wrote: no positions, no edges → a left-to-right chain, trigger first.
  {
    const { errors, page } = await open(desktop, 'legacy', 4)
    const positions = await nodePositions(page)
    assert.ok(positions.hourly.x < positions.fetch.x, 'the trigger leads')
    assert.ok(positions.fetch.x < positions.changed.x && positions.changed.x < positions.tell.x, 'steps run left to right')
    assert.equal(positions.hourly.y, positions.tell.y)
    assert.equal(await page.locator('[data-workflow-connection]').count(), 3, 'the saved sequence is drawn')
    await shoot(page, 'desktop-legacy')
    assert.deepEqual(errors, [])
    await page.close()
  }

  // An empty canvas offers Add step right there.
  {
    const { errors, page } = await open(desktop, 'empty', 0)
    await page.getByText('No steps yet').waitFor()
    await shoot(page, 'desktop-empty')
    await page.getByTestId('workflow-empty-add-step').click()
    await page.getByRole('menu').waitFor()
    await shoot(page, 'desktop-empty-menu')
    await page.getByRole('menuitem', { name: 'Scheduled trigger' }).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-workflow-node-id]:not([data-workflow-handle-kind])').length === 1)
    assert.equal(await page.getByText('No steps yet').count(), 0)
    await page.getByTestId('workflow-step-settings').waitFor()
    assert.deepEqual(errors, [])
    await page.close()
  }
  await desktop.close()

  // A phone: the same canvas, settings in a sheet, 44 px controls.
  const phone = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { height: 844, width: 390 } })
  phone.setDefaultNavigationTimeout(300_000)
  {
    const { errors, page } = await open(phone, 'saved', 5)
    assert.equal(await page.getByTestId('workflow-step-settings').count(), 0)
    const level = await page.getByTestId('workflow-zoom-level').boundingBox()
    assert.ok(level.height >= 44, `controls are ${level.height} px tall under a finger`)
    await shoot(page, 'phone-saved')
    // At the 40% floor the chain is wider than the phone; the middle step is on screen.
    const pickNode = page.locator('[data-workflow-node-id="pick"]:not([data-workflow-handle-kind])')
    await pickNode.locator('[data-workflow-node-card]').tap()
    const sheet = page.getByRole('dialog', { name: 'Step settings' })
    await sheet.waitFor()
    assert.equal(await sheet.getByLabel('Name').inputValue(), 'Pick latest version')
    await shoot(page, 'phone-saved-settings')
    await sheet.getByRole('button', { name: 'Close step settings' }).click()
    await sheet.waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
    await page.close()
  }
  {
    const { errors, page } = await open(phone, 'empty', 0)
    await page.getByText('No steps yet').waitFor()
    await shoot(page, 'phone-empty')
    assert.deepEqual(errors, [])
    await page.close()
  }
  await phone.close()

  console.log(`workflow-designer e2e: passed\n${shots.map((shot) => `  ${shot}`).join('\n')}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}

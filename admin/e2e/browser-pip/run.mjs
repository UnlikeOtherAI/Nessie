import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The browser miniature and its popped-out window, headless, over the
 * fixture's fake browser (`fixture.tsx`): the miniature's lights, minimise
 * and restore, Take control, the pop-out window at each size with its chrome
 * arriving, the tabs and the hand-back. Screenshots and a resize recording go
 * outside the checkout.
 */
const evidence = resolve(process.env.BROWSER_PIP_EVIDENCE_DIR || resolve(REPO_ROOT, '.artifacts', 'browser-pip'))
await mkdir(evidence, { recursive: true })
const fixture = (query) => `${ADMIN_URL}/e2e/browser-pip/index.html?${query}`
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const errors = []
const watch = (page) => page.on('pageerror', (error) => errors.push(error.message))

try {
  // The miniature in the conversation's corner, its lights, minimise and Take control.
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()
    watch(page)
    // A fresh dev server prepares its dependencies on the first request.
    await page.goto(fixture('controller=agent'), { timeout: 180_000 })
    const card = page.locator('.browser-pip')
    await card.locator('img').waitFor({ timeout: 120_000 })
    await page.getByText('Ada has control').waitFor()
    await page.screenshot({ path: resolve(evidence, 'miniature-1280.png') })
    await page.getByRole('button', { name: 'Preview window controls' }).hover()
    await page.getByRole('button', { name: 'Hide preview' }).waitFor({ state: 'visible' })
    await page.waitForTimeout(400)
    await card.screenshot({ path: resolve(evidence, 'miniature-lights.png') })
    await page.getByRole('button', { name: 'Minimise preview' }).click()
    const pill = page.getByRole('button', { name: 'Show Ada’s browser' })
    await pill.waitFor()
    await card.waitFor({ state: 'detached' })
    await page.waitForTimeout(300)
    await page.screenshot({ path: resolve(evidence, 'miniature-minimised.png') })
    await pill.click()
    await card.locator('img').waitFor()
    await page.locator('.browser-pip').getByRole('button', { name: 'Take control' }).click()
    assert.equal(await page.getByTestId('opened').textContent(), 'take-control')
    await page.getByRole('button', { name: 'Open Ada’s browser' }).click()
    assert.equal(await page.getByTestId('opened').textContent(), 'column')
    const sockets = await page.evaluate(() => window.__browserPip.inputs.length)
    assert.equal(sockets, 0, 'the miniature never sends a gesture')
    await page.getByRole('button', { name: 'Preview window controls' }).hover()
    await page.getByRole('button', { name: 'Hide preview' }).click()
    await card.waitFor({ state: 'detached' })
    assert.equal(await pill.count(), 0, 'closing leaves nothing in the corner')
    await context.close()
  }

  // Pop out: the browser's own picture-in-picture window holds the live
  // browser, the miniature steps aside, and closing the window brings it back.
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()
    watch(page)
    await page.goto(fixture('controller=agent'), { timeout: 180_000 })
    const card = page.locator('.browser-pip')
    await card.locator('img').waitFor({ timeout: 120_000 })
    await page.getByRole('button', { name: 'Preview window controls' }).hover()
    await page.getByRole('button', { name: 'Open in its own window' }).click()
    await page.waitForFunction(() => Boolean(
      window.documentPictureInPicture?.window?.document.querySelector('.floating-browser img'),
    ))
    await card.waitFor({ state: 'detached' })
    const popped = await page.evaluate(() => {
      const target = window.documentPictureInPicture.window.document
      const root = target.querySelector('.floating-browser')
      return {
        background: getComputedStyle(root).backgroundColor,
        label: target.querySelector('.browser-control-bar-label')?.textContent,
        styled: getComputedStyle(root).display,
      }
    })
    assert.equal(popped.styled, 'flex', 'the window adopted the admin stylesheet')
    assert.equal(popped.label, 'Ada has control')
    await page.evaluate(() => window.documentPictureInPicture.window.close())
    await card.locator('img').waitFor()
    await context.close()
  }

  // A narrow conversation keeps its words: no miniature on a phone-width column.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    watch(page)
    await page.goto(fixture('controller=agent'))
    await page.locator('[data-ready="true"]').waitFor()
    assert.equal(await page.locator('.browser-pip').isVisible(), false)
    await page.screenshot({ path: resolve(evidence, 'miniature-390.png') })
    await context.close()
  }

  // The popped-out window at three sizes, then growing while recorded.
  {
    const context = await browser.newContext({
      recordVideo: { dir: evidence, size: { width: 1280, height: 720 } },
      viewport: { width: 1280, height: 720 },
    })
    const page = await context.newPage()
    watch(page)
    await page.goto(fixture('view=gallery&controller=agent'))
    await page.locator('.floating-browser img').first().waitFor()
    await page.waitForTimeout(1_400)
    await page.screenshot({ path: resolve(evidence, 'window-sizes.png') })
    const frames = page.getByTestId('float-frame')
    assert.equal(await frames.nth(0).locator('.fb-row--toolbar').isVisible(), false, 'small: the page alone')
    assert.equal(await frames.nth(1).locator('.fb-row--toolbar').isVisible(), true, 'wider: the toolbar')
    assert.equal(await frames.nth(1).getByRole('tab').first().isVisible(), false)
    assert.equal(await frames.nth(2).getByRole('tab').first().isVisible(), true, 'larger: the tabs')

    await page.goto(fixture('view=float&w=300&h=190&controller=agent'))
    await page.locator('.floating-browser img').waitFor()
    await page.waitForTimeout(1_000)
    const frame = page.getByTestId('float-frame')
    const steps = [[360, 230], [460, 290], [560, 350], [680, 430], [820, 520], [460, 290], [300, 190]]
    for (const [width, height] of steps) {
      await frame.evaluate((element, size) => {
        element.style.transition = 'width 600ms cubic-bezier(0.22, 1, 0.36, 1), height 600ms cubic-bezier(0.22, 1, 0.36, 1)'
        element.style.width = `${size.width}px`
        element.style.height = `${size.height}px`
      }, { height, width })
      await page.waitForTimeout(900)
    }
    // Small, the window is the page; a pointer brings up who has control.
    await frame.locator('.fb-stage').hover()
    await frame.getByRole('button', { name: 'Take control' }).waitFor({ state: 'visible' })
    await page.waitForTimeout(400)
    await page.screenshot({ clip: { height: 280, width: 420, x: 0, y: 0 }, path: resolve(evidence, 'window-small-hover.png') })
    await context.close()
  }

  // Take control, the tabs and Hand back in a full-size window of Nessie Desktop.
  for (const platform of ['macos', 'windows']) {
    const context = await browser.newContext({ viewport: { width: 1000, height: 640 } })
    const page = await context.newPage()
    watch(page)
    await page.goto(fixture(`view=float&w=860&h=540&frame=desktop&platform=${platform}&controller=agent`))
    const frame = page.getByTestId('float-frame')
    await frame.locator('img').waitFor()
    await frame.getByText('Ada has control').first().waitFor()
    await page.waitForTimeout(1_200)
    await frame.screenshot({ path: resolve(evidence, `window-agent-${platform}.png`) })
    await frame.getByRole('button', { name: 'Take control' }).first().click()
    await frame.getByText('You have control').first().waitFor()
    await frame.getByRole('tab', { name: /Getting started/ }).click()
    await page.waitForFunction(() => window.__browserPip.activeTab === 1)
    await frame.getByRole('tab', { name: /Getting started/, selected: true }).waitFor()
    await page.waitForTimeout(1_400)
    await frame.screenshot({ path: resolve(evidence, `window-driving-${platform}.png`) })
    await frame.getByRole('button', { name: 'Hand back to Ada' }).first().click()
    await frame.getByText('Ada has control').first().waitFor()
    await context.close()
  }

  // Someone else at the controls: the button waits, it does not snatch.
  {
    const context = await browser.newContext({ viewport: { width: 1000, height: 640 } })
    const page = await context.newPage()
    watch(page)
    await page.goto(fixture('view=float&w=860&h=540&controller=someone'))
    const frame = page.getByTestId('float-frame')
    await frame.getByText('Someone else has control').first().waitFor()
    assert.equal(await frame.getByRole('button', { name: 'Take control' }).first().isDisabled(), true)
    await context.close()
  }

  assert.deepEqual(errors, [])
  console.log(`Browser miniature and pop-out window journeys passed; evidence in ${evidence}`)
} finally {
  await browser.close()
  await stopProcess(server)
}

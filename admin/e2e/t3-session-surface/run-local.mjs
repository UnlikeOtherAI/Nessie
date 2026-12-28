import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/t3-local-session')
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_T3_LOCAL_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ locale: 'en-GB', hasTouch: width === 390, viewport: { width, height: 900 } })
    const page = await context.newPage()
    page.setDefaultTimeout(120_000)
    const errors = []
    page.on('response', async response => {
      if (response.status() >= 500) console.error(response.url(), (await response.text()).slice(0, 400))
    })
    page.on('pageerror', (error) => {
      console.error('[pageerror]', error)
      errors.push(String(error))
    })
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error('[console.error]', msg.text())
    })

    await page.goto(`${ADMIN_URL}/e2e/t3-session-surface/local-session.html`)
    await page.getByText('Plan a Nessie Software Factory').first().waitFor()
    await page.getByText('The local T3 bridge is active on Maxis', { exact: false }).waitFor()
    assert.equal(await page.getByText('Read-only — link Dev environment', { exact: false }).count(), 0)
    await page.screenshot({ path: resolve(output, `initial-${width}.png`), fullPage: true })

    const timeline = page.locator('[data-t3-timeline]')
    const cursors = () => page.locator('[data-cursors]').getAttribute('data-cursors')
    assert.equal(await cursors(), '')
    assert.ok(await timeline.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight < 2))
    for (const [first, next, expected] of [[33, 17, 'first'], [17, 1, 'first,before+2=/']]) {
      const anchor = page.getByText(`Print proof ${first + 3}`, { exact: true })
      await timeline.hover()
      const offset = await timeline.evaluate(el => el.scrollTop)
      await page.mouse.wheel(0, 140 - offset)
      await page.waitForFunction(() => Math.abs(document.querySelector('[data-t3-timeline]').scrollTop - 140) < 2)
      const before = (await anchor.boundingBox()).y
      assert.ok(before >= 0 && before < 900)
      await page.getByText(`Print proof ${next}`, { exact: true }).waitFor()
      const after = (await anchor.boundingBox()).y
      assert.ok(Math.abs(before - after) < 2, `anchor shifted from ${before} to ${after}`)
      assert.equal(await cursors(), expected)
      console.log(`History at ${width}px: proof ${first + 3} stayed at ${after}px, cursors ${expected}`)
    }
    await page.mouse.wheel(0, -10000)
    await page.getByText('Earlier turn before cursor boundary', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Load earlier activity', exact: true }).count(), 0)
    const proofs = await timeline.getByText(/^Print proof \d+$/).allTextContents()
    assert.deepEqual(proofs, Array.from({ length: 48 }, (_, i) => `Print proof ${i + 1}`))
    assert.equal(await cursors(), 'first,before+2=/')
    await page.screenshot({ path: resolve(output, `oldest-${width}.png`) })

    // Expanding work still works after the conversation cursor is exhausted.
    await page.getByRole('button', { name: 'Load work details' }).click()
    await page.getByText('Build finished', { exact: true }).waitFor()
    // Lazy turn item hydration
    await page.locator('[data-t3-item-type="command_execution"] summary').click()
    await page.getByRole('button', { name: 'Load full item', exact: true }).click()
    await page.getByText('39 passing (3.2s)', { exact: false }).waitFor()

    // Inline approval response
    await page.getByRole('button', { name: 'Approve', exact: true }).click()
    await page.getByRole('button', { name: 'Approve', exact: true }).waitFor({ state: 'hidden' })
    await page.getByText('Resolved · Maxis', { exact: true }).waitFor()
    assert.equal(await page.getByText('Approval required', { exact: false }).count(), 0)

    // Send / steer message via enabled composer
    const composer = page.locator('textarea').first()
    assert.equal(await composer.getAttribute('placeholder'), 'Steer this run…')
    await composer.fill('Check the build after this turn')
    const queue = page.getByRole('button', { name: 'Queue', exact: true })
    await queue.waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.screenshot({ path: resolve(output, `queue-${width}.png`) })
    await queue.click()
    await page.locator('[data-queued="Check the build after this turn"]').waitFor({ state: 'attached' })
    assert.equal(await composer.inputValue(), '')
    assert.equal(await composer.getAttribute('placeholder'), 'Steer this run…')
    await composer.fill('Ship the verified local bridge')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await page.getByText('Ship the verified local bridge', { exact: true }).waitFor()

    // Stop active run
    await page.getByRole('button', { name: 'Stop', exact: true }).click()
    assert.equal(await page.getByRole('button', { name: 'Stop', exact: true }).count(), 0)
    await composer.fill('Start a new turn')
    assert.equal(await queue.count(), 0)
    await composer.clear()

    await page.getByRole('button', { name: 'Branches & Pull Requests', exact: true }).click()
    await page.getByRole('button', { name: 'Load diff', exact: true }).click()
    await page.getByText('+bridge ok', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Workspace & Files', exact: true }).click()
    await page.getByRole('button', { name: 'Browse files', exact: true }).click()
    await page.getByRole('listitem').filter({ hasText: 'executor/src/t3-local-bridge.ts' }).waitFor()
    await page.getByRole('button', { name: 'Workspace & Files', exact: true }).click()
    // Verify no horizontal overflow and zero page errors
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.screenshot({ path: resolve(output, `after-${width}.png`), fullPage: true })
    await page.goto(`${ADMIN_URL}/e2e/t3-session-surface/local-session.html?retry`)
    await timeline.hover()
    await page.mouse.wheel(0, -10000)
    await page.getByRole('alert').filter({ hasText: 'Retry history' }).waitFor()
    await page.mouse.wheel(0, -100)
    assert.equal(await cursors(), 'first')
    await page.getByRole('button', { name: 'Load earlier activity', exact: true }).click()
    await page.getByText('Print proof 17', { exact: true }).waitFor()
    assert.equal(await cursors(), 'first,first')
    // With no scrollbar, upward intent still works. Stop after four short pages.
    await page.goto(`${ADMIN_URL}/e2e/t3-session-surface/local-session.html?short`)
    await timeline.hover()
    assert.equal(await cursors(), '')
    if (width === 390) {
      const device = await context.newCDPSession(page)
      for (const [type, y] of [['touchStart', 360], ['touchMove', 390], ['touchMove', 450], ['touchEnd', null]]) {
        await device.send('Input.dispatchTouchEvent', { type, touchPoints: y ? [{ x: 180, y }] : [] })
      }
      await device.detach()
    } else await page.mouse.wheel(0, -120)
    await page.getByText('Print proof 2', { exact: true }).waitFor()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await cursors(), '5,4,3,2')
    await page.mouse.wheel(0, -80)
    await page.getByText('Print proof 1', { exact: true }).waitFor()
    assert.equal(await cursors(), '5,4,3,2,1')
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`Verified local T3 session surface at ${width}px`)
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}

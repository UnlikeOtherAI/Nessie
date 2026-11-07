import assert from 'node:assert/strict'
import { installDocumentFixtures } from '../document-reader/fixtures.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

/** The installed wrappers share this web gesture; their platform bridge is simulated here. */
export const verifyNativePull = async browser => {
  const results = []
  for (const platform of ['ios', 'android']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await context.addInitScript(platform => {
      window.ReactNativeWebView = { postMessage: () => {} }
      window.__nessieNativeShell = { platform, formFactor: 'phone', navigation: 'tabs' }
    }, platform)
    const { documentFixture: fixture } = await installDocumentFixtures(context)
    const page = await context.newPage()
    const reads = []
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { const path = new URL(request.url()).pathname
      if (path.startsWith('/api/knowledge-base/')) reads.push(path) })
    try {
      await page.goto(`${ADMIN_URL}/knowledge-base?view=columns`, { timeout: 120_000 })
      const current = page.locator('[data-phone-navigation-layer="current"]')
      const shared = current.getByTitle('Shared Documents', { exact: true })
      await shared.waitFor()
      await page.waitForTimeout(400)
      const bounds = await shared.boundingBox()
      assert(bounds)
      const before = reads.length
      fixture.otherSpace.name = 'Renamed before manual refresh'
      const cdp = await context.newCDPSession(page)
      const x = Math.round(bounds.x + bounds.width / 2)
      const y = Math.max(450, Math.round(bounds.y + bounds.height + 40))
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + 190 }] })
      assert.equal(await current.locator('[data-phone-navigation-refresh]').getAttribute('data-armed'), 'true')
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await current.getByTitle(fixture.otherSpace.name, { exact: true }).waitFor()
      assert(reads.slice(before).includes('/api/knowledge-base/root'))
      assert.equal(await shared.count(), 0)
      fixture.otherSpace.name = 'Renamed while app was backgrounded'
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('nessie:native-app-foreground', { detail: true })))
      await current.getByTitle(fixture.otherSpace.name, { exact: true }).waitFor()
      assert.deepEqual(errors, [])
      results.push({ platform, gestureArmed: true, refreshedSelectedTeamDocs: true, foregroundReconciled: true })
    } finally { await context.close() }
  }
  return results
}

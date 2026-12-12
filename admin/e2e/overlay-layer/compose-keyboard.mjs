import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

// The iOS wrapper ends its WebView at the keyboard's top edge. Unlike Safari's
// visual-viewport resize, this changes the layout viewport and media queries.
// Headless browsers cannot show an iPad keyboard; resize the frame it gives us
// and prove the real New message page keeps its editor, caret and draft.
export const composeKeyboardCase = async (browser, shot) => {
  for (const formFactor of ['ipad', 'phone']) {
    const width = formFactor === 'ipad' ? 1024 : 390
    const context = await browser.newContext({ hasTouch: true, viewport: { width, height: 768 } })
    await context.addInitScript((shape) => {
      window.__nessieNativeShell = { formFactor: shape, platform: 'ios' }
      window.ReactNativeWebView = { postMessage() {} }
    }, formFactor)
    await context.route('**/api/**', (route) => {
      if (new URL(route.request().url()).pathname === '/api/v1/identity/auth/me') {
        return route.fulfill({ json: { data: {
          context: { organizationId: 'org', projectId: 'project', teamId: 'team' },
          memberships: [],
          user: { id: 'viewer', displayName: 'Keyboard tester', roleIds: ['owner'], superAdmin: false },
        } } })
      }
      return route.fulfill({ status: 404, json: { error: { message: 'not in fixture' } } })
    })
    try {
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      await page.goto(`${ADMIN_URL}/e2e/overlay-layer/index.html?start=compose`)
      const editor = page.locator('.mention-editor:visible')
      await editor.waitFor()
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
      await editor.tap()
      await page.waitForFunction(() => document.activeElement?.matches('.mention-editor'))
      const original = await editor.elementHandle()
      const layout = formFactor === 'ipad' ? 'split' : 'single'
      assert.equal(await page.locator('main').getAttribute('data-layout'), layout)

      // First tap with an empty draft, then opening, moving and changing the
      // keyboard around the old 600px height boundary, including repeated opens.
      for (const height of [520, 610, 590, 360, 768, 480, 768]) {
        await page.setViewportSize({ width, height })
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
        assert.equal(await page.locator('main').getAttribute('data-layout'), layout,
          `${formFactor}: keyboard frame height ${height} keeps the navigation layout`)
        assert.equal(await original.evaluate((node) => node.isConnected && document.activeElement === node), true,
          `${formFactor}: keyboard frame height ${height} keeps the original editor focused`)
        await page.keyboard.type('a')
      }
      assert.equal(await editor.innerText(), 'aaaaaaa', 'typing continues in the same draft')
      await page.setViewportSize({ width, height: 480 })
      await page.screenshot({ path: shot(`${formFactor}-compose-keyboard.png`) })

      if (formFactor === 'ipad') {
        // Height is ignored only for the known iPad; real Split View width
        // changes must still select the narrow screen, even with a keyboard up.
        await page.setViewportSize({ width: 599, height: 480 })
        await page.waitForFunction(() => document.querySelector('main')?.dataset.layout === 'single')
        await page.setViewportSize({ width: 600, height: 480 })
        await page.waitForFunction(() => document.querySelector('main')?.dataset.layout === 'split')
      }
      assert.deepEqual(errors, [], `${formFactor}: no page errors`)
    } finally {
      await context.close()
    }
  }
}

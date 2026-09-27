import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

// Browser automation cannot open the iPad's OS keyboard. Model its independent
// visual viewport (including the delayed pan reset) without shrinking the
// layout viewport; verify the real composer and shell CSS in a browser.
export const webKeyboardCase = async (browser, shot) => {
  for (const [name, width] of [['tablet', 1024], ['phone', 390]]) {
    const context = await browser.newContext({ hasTouch: true, viewport: { width, height: 800 } })
    await context.addInitScript(() => {
      const viewport = Object.assign(new EventTarget(), {
        height: 800, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1,
      })
      Object.defineProperty(window, 'visualViewport', { value: viewport })
      window.setKeyboardViewport = (height, offsetTop = 0) => {
        Object.assign(viewport, { height, offsetTop })
        viewport.dispatchEvent(new Event('resize'))
        viewport.dispatchEvent(new Event('scroll'))
      }
    })
    await context.route('**/api/**', (route) => route.fulfill({ json: { data: [] } }))
    try {
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      await page.goto(`${ADMIN_URL}/e2e/overlay-layer/index.html?start=keyboard`)
      const editor = page.locator('.mention-editor')
      await editor.waitFor()
      const original = await editor.elementHandle()
      await page.locator('[data-keyboard-feed]').evaluate((feed) => { feed.scrollTop = 160 })

      const assertBounds = async (height, top) => {
        await page.evaluate(([h, t]) => window.setKeyboardViewport(h, t), [height, top])
        await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
        const bounds = await page.evaluate(() => {
          const rect = (selector) => {
            const node = document.querySelector(selector)
            const box = node?.getBoundingClientRect()
            return box ? { top: box.top, bottom: box.bottom } : null
          }
          return {
            account: rect('[data-keyboard-account]'),
            editor: rect('.mention-editor'),
            frame: rect('[data-keyboard-frame]'),
            header: rect('.admin-topbar'),
            tabs: rect('.mobile-tabbar'),
            rootTop: document.scrollingElement.scrollTop,
            feedTop: document.querySelector('[data-keyboard-feed]').scrollTop,
            padding: getComputedStyle(document.querySelector('.admin-compose').parentElement).paddingBottom,
          }
        })
        assert.equal(bounds.frame.top, top, `${name}: the whole frame tracks the visible top`)
        assert.equal(bounds.header.top, top, `${name}: the menu/header stays visible`)
        assert.equal(bounds.tabs?.bottom ?? bounds.frame.bottom, top + height, `${name}: no gap at the visible floor`)
        assert.ok(bounds.editor.top >= top && bounds.editor.bottom <= top + height, `${name}: editor above keyboard`)
        assert.equal(bounds.padding, '14px', `${name}: no second keyboard spacer`)
        assert.equal(bounds.rootTop, 0, `${name}: conversation scrolling stays local`)
        assert.equal(bounds.feedTop, 160, `${name}: reader's history position survives`)
        if (bounds.account) assert.ok(bounds.account.bottom <= top + height, 'account menu remains in the sidebar')
        return bounds
      }

      for (let cycle = 0; cycle < 3; cycle += 1) {
        await editor.tap()
        await page.keyboard.type('a')
        await assertBounds(480, 0)
        await assertBounds(480, 64)
        // Dismissing from the keyboard can leave the field focused. Nothing
        // here relies on blur to know whether the keyboard is still visible.
        await assertBounds(800, 64)
        await assertBounds(800, 0)
        assert.equal(await original.evaluate((node) => node.isConnected && document.activeElement === node), true)
      }
      await assertBounds(740, 0) // browser toolbar changes are below the old keyboard threshold
      await assertBounds(800, 0)
      assert.equal(await editor.innerText(), 'aaa', `${name}: original draft survives repeated keyboard cycles`)
      await page.screenshot({ path: shot(`web-${name}-keyboard-closed.png`) })
      await assertBounds(480, 64)
      await page.screenshot({ path: shot(`web-${name}-keyboard-open.png`), clip: { x: 0, y: 64, width, height: 480 } })
      assert.deepEqual(errors, [], `${name}: no browser errors`)
    } finally {
      await context.close()
    }
  }
}

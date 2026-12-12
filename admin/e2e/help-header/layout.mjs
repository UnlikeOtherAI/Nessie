import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_ROOT, ADMIN_PORT, ADMIN_URL } from '../navigation/lib/config.mjs'

const output = process.env.HELP_HEADER_EVIDENCE_DIR
if (!output) throw new Error('Set HELP_HEADER_EVIDENCE_DIR outside the checkout')
const base = process.env.HELP_LAYOUT_BASE === '1'
const server = await createServer({ root: ADMIN_ROOT, server: { port: ADMIN_PORT, strictPort: true,
  host: '127.0.0.1' }, optimizeDeps: { entries: ['e2e/help-header/layout.html'] } })
await server.listen()
let browser
try {
  const origin = ADMIN_URL
  assert.ok((await (await fetch(origin + '/e2e/help-header/layout.html')).text()).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  browser = await launchBrowser()
  for (const width of [1280, 390]) for (const state of ['chat', 'teaching', 'loading']) {
    const context = await browser.newContext({ viewport: { width, height: 900 },
      hasTouch: width === 390 || state === 'teaching' })
    await context.addInitScript(() => localStorage.setItem('nessie.assistant.width', '400'))
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${origin}/e2e/help-header/layout.html?${state}=1`)
    await page.getByRole('button', { name: 'Open assistant', exact: true }).click()
    const rail = page.getByTestId('help-rail')
    await rail.waitFor()
    await rail.evaluate(async (node) => {
      await Promise.all(node.parentElement.getAnimations().map((animation) => animation.finished))
    })
    if (state !== 'loading') await page.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    if (!base) {
      if (state === 'loading') {
        const status = rail.getByRole('status')
        await status.locator('.animate-spin').waitFor()
        const centered = await status.evaluate((node) => {
          const box = node.getBoundingClientRect(), parent = node.parentElement.getBoundingClientRect()
          return Math.abs(box.x + box.width / 2 - parent.x - parent.width / 2) < 2
            && Math.abs(box.y + box.height / 2 - parent.y - parent.height / 2) < 2
        })
        assert.ok(centered)
      } else {
        assert.equal(await rail.locator('[data-site-agent-message="assistant"]').innerText(),
          'Nessie\nIs there anything I can help you with?')
        if (width === 1280) {
          const separator = page.getByRole('separator')
          if (state === 'teaching') await separator.tap()
          await separator.hover()
          await page.waitForFunction(() => getComputedStyle(document.querySelector('.column-resize-handle')).opacity === '1')
          assert.equal(await separator.locator('.column-resize-handle').evaluate((node) => getComputedStyle(node).opacity), '1')
          const previous = Number(await separator.getAttribute('aria-valuenow'))
          const box = await separator.boundingBox()
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
          await page.mouse.down()
          await page.mouse.move(box.x - 60, box.y + box.height / 2, { steps: 5 })
          await page.mouse.up()
          assert.ok(Number(await separator.getAttribute('aria-valuenow')) > previous)
          await separator.press('Home')
          assert.equal(await separator.getAttribute('aria-valuenow'), '320')
          await separator.press('ArrowLeft')
          await separator.press('Home')
          for (let value = 336; value <= previous; value += 16) {
            await separator.press('ArrowLeft')
            await page.waitForFunction((expected) =>
              document.querySelector('[role="separator"]').getAttribute('aria-valuenow') === String(expected), value)
          }
        }
      }
      if (state !== 'loading') {
        assert.ok(await rail.evaluate((node) => {
          const panel = node.getBoundingClientRect()
          const rule = node.querySelector('form').getBoundingClientRect()
          const teaching = node.querySelector('[data-testid="site-agent-teaching"]')?.getBoundingClientRect()
          return Math.abs(rule.left - panel.left) < 2 && Math.abs(rule.right - panel.right) < 2
            && (!teaching || (Math.abs(teaching.left - panel.left) < 2 && Math.abs(teaching.right - panel.right) < 2))
        }))
      }
      if (width === 1280) {
        await page.waitForFunction(() => {
          const separator = document.querySelector('[role="separator"]')
          return Math.abs(separator.parentElement.getBoundingClientRect().width - 400) < 2
        })
        await page.getByRole('separator').hover()
        await page.waitForFunction(() => getComputedStyle(document.querySelector('.column-resize-handle')).opacity === '1')
      }
    }
    await page.screenshot({ path: resolve(output, `${state}-${width}.png`), animations: 'disabled' })
    if (!base && state !== 'loading') {
      await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Help with this page')
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await page.getByText('Ready to help.', { exact: true }).waitFor()
    }
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`Passed ${state} ${width}`)
  }
} finally { await browser?.close(); await server.close() }

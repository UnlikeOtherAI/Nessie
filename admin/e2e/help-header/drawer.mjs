import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_ROOT, ADMIN_PORT, ADMIN_URL } from '../navigation/lib/config.mjs'

const output = process.env.HELP_HEADER_EVIDENCE_DIR
if (!output) throw new Error('Set HELP_HEADER_EVIDENCE_DIR outside the checkout')
const before = process.env.HELP_HEADER_PHASE === 'before'
const server = await createServer({ root: ADMIN_ROOT, configFile: false,
  plugins: [react(), tailwindcss()],
  resolve: { dedupe: ['react', 'react-dom'], alias: {
    '@nessie/client-core': resolve(ADMIN_ROOT, '../packages/client-core/src/index.ts'),
    '@nessie/schemas/team-interface': resolve(ADMIN_ROOT, '../packages/schemas/src/team-interface.ts'),
    '@nessie/schemas': resolve(ADMIN_ROOT, '../packages/schemas/src/index.ts'),
    '@nessie/executor-protocol': resolve(ADMIN_ROOT, '../executor/packages/protocol/src'),
    '@unlikeotherai/billing-statement-protocol': resolve(ADMIN_ROOT, '../packages/billing-statement-protocol/src/index.ts'),
    '@nessie/screen-bar': resolve(ADMIN_ROOT, '../packages/screen-bar/src/index.ts'),
    '@nessie/site-agent-browser': resolve(ADMIN_ROOT, '../packages/site-agent-browser/src/index.ts'),
  } },
  cacheDir: resolve(ADMIN_ROOT, 'node_modules/.vite-help-drawer'),
  server: { host: '127.0.0.1', port: ADMIN_PORT, strictPort: true },
  optimizeDeps: { entries: ['e2e/help-header/index.html'] } })
await server.listen()
let browser
const receipts = []
try {
  assert.ok((await (await fetch(ADMIN_URL + '/e2e/help-header/index.html')).text()).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const shot = async (state) => {
      await page.waitForTimeout(350)
      await page.screenshot({ path: resolve(output, (before ? 'before' : 'after') + '-' + state + '-' + width + '.png') })
    }
    for (const variant of ['shared', 'local', 'chat-only']) {
      const shared = variant !== 'local'
      const chatOnly = variant === 'chat-only'
      await page.goto(ADMIN_URL + '/e2e/help-header/index.html?simple=1'
        + (shared ? '&assistantFixture=1' : '') + (chatOnly ? '&chatOnly=1' : ''))
      const action = page.getByRole('button', { name: shared ? 'Assistant' : 'Show help', exact: true })
      const rail = page.locator('[data-testid="help-rail"]:visible:not([inert] *):not([hidden] *)')
      await action.click()
      await rail.waitFor()
      if (width === 1280) {
        await action.click()
        if (variant === 'shared') await shot('header-dismissal')
        if (!before) {
          await rail.waitFor({ state: 'hidden' })
          await action.click()
          await rail.waitFor()
          if (shared) {
            if (!chatOnly) await rail.getByRole('tab', { name: 'Assistant', exact: true }).click()
            await rail.getByRole('textbox', { name: 'Message', exact: true }).fill('Keep this draft')
            await action.click()
            await rail.waitFor({ state: 'hidden' })
            await action.click()
            await rail.waitFor()
            assert.equal(await rail.getByRole('textbox', { name: 'Message', exact: true }).inputValue(), 'Keep this draft')
          }
        }
      }
      if (before) break
      if (await rail.count()) {
        await rail.getByRole('button', { name: chatOnly ? 'Close' : 'Hide help', exact: true }).click()
        await rail.waitFor({ state: 'hidden' })
      }
      await action.click()
      await rail.waitFor()
      await page.keyboard.press('Escape')
      // The local wide rail is in-page content and owns no Escape.
      if (!before && (shared || width === 390)) await rail.waitFor({ state: 'hidden' })
      receipts.push({ width, variant, headerToggle: width === 1280 && !before })
    }
    await page.goto(ADMIN_URL + '/e2e/help-header/index.html?simple=1&assistantFixture=1&helpOpen=1&blocking=1')
    const dialog = page.getByRole('dialog', { name: 'Make a decision' })
    await dialog.waitFor()
    const rail = page.locator('[data-testid="help-rail"]:visible:not([inert] *):not([hidden] *)')
    await rail.waitFor()
    await shot('blocking-dialog')
    if (!before) {
      const coversRail = await dialog.evaluate((node, railElement) => {
        const box = railElement.getBoundingClientRect()
        const scrim = node.parentElement
        return scrim.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      }, await rail.elementHandle())
      assert.ok(coversRail, 'The blocking dialog and its scrim cover the assistant')
      for (let index = 0; index < 6; index += 1) {
        await page.keyboard.press('Tab')
        assert.ok(await dialog.evaluate((node) => node.contains(document.activeElement)), 'Focus stays in the dialog')
      }
      await dialog.getByRole('button', { name: 'Continue', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      await rail.waitFor()
      await page.reload()
      await dialog.waitFor()
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await rail.waitFor()
    }
    assert.deepEqual(errors, [])
    receipts.push({ width, blockingDialog: !before, errors })
    await context.close()
    console.log((before ? 'Captured' : 'Passed') + ' help drawer and blocking dialog at ' + width + 'px')
  }
  await writeFile(resolve(output, (before ? 'before' : 'after') + '-receipt.json'), JSON.stringify(receipts, null, 2))
} finally { await browser?.close(); await server.close() }

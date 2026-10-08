import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installTodoProgressFixture } from './fixtures.mjs'

const shots = resolve(process.env.TODO_PROGRESS_EVIDENCE ?? 'e2e/screenshots/todo-private-visibility')
await mkdir(shots, { recursive: true })
let server, browser
try {
  server = await startAdmin({ reuseExisting: false })
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const fixture = await installTodoProgressFixture(context, { privateHome: true })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.setDefaultTimeout(30_000)
    try {
      await page.goto(`${ADMIN_URL}/channels/${fixture.ids.channel}/threads/${fixture.ids.thread}`,
        { waitUntil: 'domcontentloaded', timeout: 120_000 })
      if (width < 600) await page.getByRole('button', { name: 'Channel sections' }).click()
      await page.getByTestId('channel-tab-to-dos').click()
      const panel = page.getByTestId('channel-todos-panel')
      await panel.getByText('Only you', { exact: true }).waitFor()
      await panel.getByTestId('agent-todo-create').click()
      const dialog = page.getByRole('dialog')
      const visibility = dialog.getByLabel('Visibility')
      await visibility.waitFor()
      assert.equal(await visibility.inputValue(), 'private')
      assert.deepEqual(await visibility.locator('option').allTextContents(), ['Only you', 'Shared with team'])
      await page.screenshot({ path: resolve(shots, `private-create-${width}.png`), fullPage: true })
      await page.goto(`${ADMIN_URL}/admin/agents/${fixture.todoAgentId}/todos/${fixture.todoId}?tab=todos`,
        { waitUntil: 'domcontentloaded', timeout: 120_000 })
      const detail = page.getByTestId('agent-todo-detail')
      await detail.getByText('Only you', { exact: true }).waitFor()
      await page.screenshot({ path: resolve(shots, `private-detail-${width}.png`), fullPage: true })
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.unhandled, [])
      console.log(`Private to-do visibility ${width}px passed`)
    } catch (error) {
      await page.screenshot({ path: resolve(shots, `failed-${width}.png`), fullPage: true })
      throw error
    } finally { await context.close() }
  }
} finally { await browser?.close(); await stopProcess(server) }

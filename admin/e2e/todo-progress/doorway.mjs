import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installTodoProgressFixture } from './fixtures.mjs'

const shots = resolve(process.env.TODO_PROGRESS_EVIDENCE ?? 'e2e/screenshots/todo-doorway')
await mkdir(shots, { recursive: true })
let server, browser
try {
  server = await startAdmin({ reuseExisting: false })
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const fixture = await installTodoProgressFixture(context)
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.setDefaultTimeout(30_000)
    const detailPath = `/admin/agents/${fixture.todoAgentId}/todos/${fixture.todoId}?tab=todos`
    const conversationPath = `/channels/${fixture.ids.channel}/threads/${fixture.ids.thread}`
    const current = page.locator('[data-phone-navigation-layer="current"]')
    const detail = current.getByTestId('agent-todo-detail')
    try {
      await page.goto(`${ADMIN_URL}${detailPath}`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
      const link = detail.getByRole('link', { name: 'Open thread', exact: true })
      await link.waitFor()
      assert.equal(await link.getAttribute('href'), conversationPath)
      await link.click()
      await page.waitForURL(`${ADMIN_URL}${conversationPath}`)
      await current.getByTestId('todo-progress-card').waitFor()
      await page.screenshot({ path: resolve(shots, `exact-conversation-${width}.png`), fullPage: true })
      await page.reload({ waitUntil: 'domcontentloaded' })
      await current.getByTestId('todo-progress-card').waitFor()
      assert.equal(new URL(page.url()).pathname, conversationPath)
      await page.goBack({ waitUntil: 'domcontentloaded' })
      await detail.waitFor()
      assert.equal(new URL(page.url()).pathname, detailPath.split('?')[0])
      await detail.getByRole('link', { name: 'Open thread', exact: true }).waitFor()
      await page.screenshot({ path: resolve(shots, `returned-detail-${width}.png`), fullPage: true })
      fixture.denyConversation()
      const refused = page.waitForResponse(response => response.url().endsWith(`/api/v1/agents/threads/${fixture.ids.thread}/conversation`)
        && response.status() === 404)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await detail.waitFor()
      await refused
      assert.equal(await detail.getByRole('link', { name: 'Open thread', exact: true }).count(), 0)
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.unhandled, [])
      console.log(`Todo doorway ${width}px passed: exact conversation, reload, Back and refused destination`)
    } catch (error) {
      await page.screenshot({ path: resolve(shots, `failed-${width}.png`), fullPage: true })
      throw error
    } finally { await context.close() }
  }
} finally { await browser?.close(); await stopProcess(server) }

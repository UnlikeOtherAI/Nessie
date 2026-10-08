import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { progressTodo } from '../../test/todo-progress-fixture.ts'
import { installTodoProgressFixture } from './fixtures.mjs'

const shots = resolve(process.env.TODO_PROGRESS_EVIDENCE ?? 'e2e/screenshots/todo-progress')
await mkdir(shots, { recursive: true })
let server, browser
const evidence = []
try {
  server = await startAdmin({ reuseExisting: false })
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'no-preference' })
    const fixture = await installTodoProgressFixture(context)
    const page = await context.newPage()
    const errors = []
    const consoleErrors = []
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.on('pageerror', error => errors.push(String(error)))
    page.setDefaultTimeout(30_000)
    const current = page.locator('[data-phone-navigation-layer="current"]')
    const card = current.getByTestId('todo-progress-card')
    try {
      await page.goto(`${ADMIN_URL}/channels/${fixture.ids.channel}/threads/${fixture.ids.thread}`,
        { timeout: 120_000, waitUntil: 'domcontentloaded' })
      await card.getByText('1/5 steps completed', { exact: true }).waitFor()
      await card.getByText('Waiting for the room list from the hotel team.', { exact: true }).waitFor()
      const running = card.getByRole('img', { name: 'Running', exact: true })
      await running.waitFor()
      const animation = await running.locator('svg').evaluate(svg => ({
        name: getComputedStyle(svg).animationName, state: getComputedStyle(svg).animationPlayState,
        duration: getComputedStyle(svg).animationDuration,
      }))
      assert.notEqual(animation.name, 'none')
      assert.equal(animation.state, 'running')
      assert.notEqual(animation.duration, '0s')
      assert.equal(await card.locator('[data-status="pending"] svg').count(), 0)
      assert.equal(await card.locator('details .todo-card-note').count(), 0)
      await page.screenshot({ path: resolve(shots, `running-${width}.png`), fullPage: true })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      assert.equal(await running.locator('svg').evaluate(svg => getComputedStyle(svg).animationName), 'none')
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      const readsBefore = fixture.reads()
      fixture.set(progressTodo())
      await page.evaluate(({ agentId, runId }) => window.__todoProgressEvent('run.updated', {
        agentId, runId, status: 'completed',
      }), { agentId: fixture.todoAgentId, runId: '00000000-0000-4000-8000-000000000203' })
      await card.locator('.todo-card-head').getByText('Open', { exact: true }).waitFor()
      assert.ok(fixture.reads() > readsBefore, 'terminal event refetched the persisted authorized checklist')
      assert.equal(await card.getByRole('img', { name: 'Running', exact: true }).count(), 0)
      assert.equal(await card.getByRole('img', { name: 'Done', exact: true }).count(), 1)
      await card.getByText('1/5 steps completed', { exact: true }).waitFor()
      await page.screenshot({ path: resolve(shots, `waiting-${width}.png`), fullPage: true })
      fixture.set(progressTodo(['completed', 'completed', 'pending', 'pending', 'pending'], 4))
      await page.evaluate(({ agentId, todoId }) => window.__todoProgressEvent('agent.todo.updated', { agentId, todoId }),
        { agentId: fixture.todoAgentId, todoId: fixture.todoId })
      await card.getByText('2/5 steps completed', { exact: true }).waitFor()
      assert.equal(await card.getByRole('img', { name: 'Done', exact: true }).count(), 2)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await card.getByText('2/5 steps completed', { exact: true }).waitFor()
      await page.screenshot({ path: resolve(shots, `completed-${width}.png`), fullPage: true })
      fixture.set(progressTodo(['completed', 'running', 'pending', 'pending', 'pending'], 4))
      await page.goto(`${ADMIN_URL}/admin/agents/${fixture.todoAgentId}/todos/${fixture.todoId}?tab=todos`,
        { waitUntil: 'domcontentloaded', timeout: 120_000 })
      const detail = current.getByTestId('agent-todo-detail')
      const detailRunning = detail.getByRole('img', { name: 'Running', exact: true }).locator('svg')
      await detailRunning.waitFor()
      const detailAnimation = await detailRunning.evaluate(svg => getComputedStyle(svg).animationName)
      assert.notEqual(detailAnimation, 'none')
      assert.equal(await detail.locator('[data-status="pending"] svg').count(), 0)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      assert.equal(await detailRunning.evaluate(svg => getComputedStyle(svg).animationName), 'none')
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.screenshot({ path: resolve(shots, `detail-running-${width}.png`), fullPage: true })
      fixture.set(progressTodo())
      await page.evaluate(({ agentId, runId }) => window.__todoProgressEvent('run.updated', {
        agentId, runId, status: 'completed',
      }), { agentId: fixture.todoAgentId, runId: '00000000-0000-4000-8000-000000000203' })
      await detail.getByRole('img', { name: 'Running', exact: true }).waitFor({ state: 'detached' })
      await detail.getByRole('img', { name: 'Done', exact: true }).waitFor()
      await detail.getByText('Waiting for the room list from the hotel team. — Check the current operations record.',
        { exact: true }).waitFor()
      await page.screenshot({ path: resolve(shots, `detail-waiting-${width}.png`), fullPage: true })
      assert.deepEqual(errors, [])
      assert.deepEqual(consoleErrors, [])
      assert.deepEqual(fixture.unhandled, [])
      evidence.push({ width, animation, detailAnimation, reducedMotion: 'none', reads: fixture.reads(), errors })
    } catch (error) {
      console.error(width, page.url(), await page.locator('body').innerText(), { errors, consoleErrors, unhandled: fixture.unhandled })
      await page.screenshot({ path: resolve(shots, `failed-${width}.png`), fullPage: true })
      throw error
    } finally { await context.close() }
  }
  await writeFile(resolve(shots, 'evidence.json'), JSON.stringify({
    boundary: 'API and activity socket fixture; production card/router/cache/CSS; no model or database writes', evidence,
  }, null, 2))
  console.log('Todo progress: desktop/phone running, reduced motion, terminal refresh, waiting, step completion and reload passed')
} finally { await browser?.close(); await stopProcess(server) }

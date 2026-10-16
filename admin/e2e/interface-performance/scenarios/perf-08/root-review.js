// Root-driven rendered review. Controlled HTTP counts, never an auth/SQL or latency claim.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { launchBrowser } from '../../../navigation/lib/browser.mjs'
import { VIEWPORTS } from '../../../navigation/lib/config.mjs'
import { waitForStackSettled } from '../../../navigation/lib/freeze.mjs'
import { channels, uid } from '../perf-00/baseline-fixture.mjs'
import { scenarios } from './messages.mjs'

const { values } = parseArgs({ options: {
  'base-url': { type: 'string' }, 'product-revision': { type: 'string' }, evidence: { type: 'string' },
} })
assert.ok(values['base-url'] && values['product-revision'] && isAbsolute(values.evidence ?? ''))
const evidence = resolve(values.evidence)
assert.ok(!evidence.replaceAll('\\', '/').includes('/.worktrees/'))
await mkdir(evidence, { recursive: true })
const baseURL = values['base-url']
const html = await fetch(baseURL).then(response => response.text())
assert.ok(html.includes('@vite/client'), 'review uses the explicitly retained Vite candidate')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const report = { productRevision: values['product-revision'], evaluatorRevision: git('rev-parse', 'HEAD'),
  fixtureMode: 'mock-http', timingAccepted: false, browser: '', cells: [] }
const browser = await launchBrowser()
report.browser = browser.version()
const threadId = channels[0].defaultThreadId
const targetId = uid(10_001)
const pathOf = request => new URL(request.url()).pathname
const read = page => page.waitForResponse(response => response.request().method() === 'GET'
  && pathOf(response.request()) === `/api/threads/${threadId}/messages/${targetId}`)
const saveReport = () => writeFile(resolve(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`)
try {
  for (const pages of [5, 20]) for (const viewport of ['desktop', 'phone']) {
    const { width, height, hasTouch } = VIEWPORTS[viewport]
    const context = await browser.newContext({ viewport: { width, height }, hasTouch,
      deviceScaleFactor: 2 })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(120_000)
    const cell = { pages, viewport, status: 'running', captures: [], pageErrors: [],
      consoleErrors: [], failedHttp: [] }
    report.cells.push(cell)
    page.on('pageerror', error => cell.pageErrors.push(error.name))
    page.on('console', message => { if (message.type() === 'error') cell.consoleErrors.push(message.text()) })
    page.on('response', response => {
      if (response.status() >= 400) cell.failedHttp.push({
        path: pathOf(response.request()), status: response.status(),
      })
    })
    const row = page.locator(`#msg-${targetId}`)
    const reveal = async () => {
      await row.scrollIntoViewIfNeeded()
      if (viewport === 'phone') {
        if (await row.getAttribute('data-actions-open') !== 'true') await row.tap()
      } else await row.hover()
    }
    const capture = async stage => {
      await waitForStackSettled(page)
      const dimensions = await page.evaluate(() => ({
        document: document.documentElement.scrollWidth, viewport: innerWidth,
      }))
      assert.ok(dimensions.document <= dimensions.viewport, `${stage}: horizontal overflow`)
      const file = `${pages}-${viewport}-${stage}.png`
      await page.screenshot({ path: resolve(evidence, file), fullPage: true })
      const sha256 = createHash('sha256').update(await readFile(resolve(evidence, file))).digest('hex')
      cell.captures.push({ stage, file, sha256, dimensions })
    }
    try {
      const scenario = scenarios.find(candidate => candidate.id === `perf-08-message-updates-${pages}-pages`)
      const fixture = await scenario.prepare({ context, page, baseURL })
      const draft = `Root retained ${pages}-page draft`
      await fixture.composer.fill(draft)
      const originalOrder = await page.locator('[data-message-id]').evaluateAll(rows =>
        rows.map(row => row.getAttribute('data-message-id')))
      await reveal()
      await capture('before')
      await row.getByRole('button', { name: 'Edit message', exact: true }).click()
      await row.getByRole('textbox', { name: 'Edit message Markdown', exact: true }).fill('Root committed older edit')
      let canonical = read(page)
      await row.getByRole('button', { name: 'Save', exact: true }).click()
      assert.equal((await canonical).status(), 200)
      await row.getByRole('textbox', { name: 'Edit message Markdown', exact: true }).waitFor({ state: 'hidden' })
      await row.getByText('Root committed older edit', { exact: true }).waitFor()
      await capture('edited')
      await reveal()
      await row.getByRole('button', { name: 'Add emoji reaction', exact: true }).click()
      await page.getByPlaceholder('Search emojis', { exact: true }).fill('thumbs up')
      canonical = read(page)
      await page.locator('button[data-unified="1f44d"]').click()
      assert.equal((await canonical).status(), 200)
      await row.getByRole('button', { name: 'Remove 👍 reaction', exact: true }).waitFor()
      await capture('reaction')
      const at = '2026-10-16T12:00:00.000Z'
      fixture.rows.set(targetId, { ...fixture.rows.get(targetId), content: 'Root external edit', editedAt: at })
      canonical = read(page)
      fixture.emit({ type: 'event', event: 'message.updated', ts: at,
        data: { messageId: targetId, threadId, editedAt: at } })
      assert.equal((await canonical).status(), 200)
      await row.getByText('Root external edit', { exact: true }).waitFor()
      assert.deepEqual(await page.locator('[data-message-id]').evaluateAll(rows =>
        rows.map(row => row.getAttribute('data-message-id'))), originalOrder, 'targeted reads preserve loaded order')
      await capture('external')
      await reveal()
      await row.getByRole('button', { name: 'Delete message', exact: true }).click()
      canonical = read(page)
      await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
      assert.equal((await canonical).status(), 200)
      await page.getByText('Message has been deleted', { exact: true }).waitFor()
      assert.equal(await row.count(), 0)
      assert.equal(await page.locator('[data-message-id]').count(), pages * 50 - 1)
      assert.equal(await fixture.composer.innerText(), draft)
      assert.equal(fixture.calls.filter(call => call.method === 'GET'
        && call.path === `/api/threads/${threadId}/messages`).length, 0)
      cell.canonicalReads = fixture.calls.filter(call => call.method === 'GET'
        && call.path === `/api/threads/${threadId}/messages/${targetId}`).length
      assert.equal(cell.canonicalReads, 4)
      assert.equal(await page.evaluate(() => JSON.stringify([
        Object.values(localStorage), Object.values(sessionStorage),
      ]).includes('Root external edit')), false, 'message bodies are not persisted')
      await capture('deleted')
      assert.deepEqual(cell.pageErrors, [])
      assert.deepEqual(cell.consoleErrors, [])
      assert.deepEqual(cell.failedHttp, [])
      cell.status = 'passed'
    } catch (error) {
      cell.status = 'failed'
      cell.error = error instanceof Error ? error.message : String(error)
      await page.screenshot({ path: resolve(evidence, `${pages}-${viewport}-failure.png`), fullPage: true })
    } finally { await saveReport(); await context.close() }
  }
} finally { await browser.close(); await saveReport() }
assert.ok(report.cells.every(cell => cell.status === 'passed'), 'root rendered review failed; inspect retained artifacts')
console.log(JSON.stringify({ cells: report.cells.length, status: 'passed', evidence }))

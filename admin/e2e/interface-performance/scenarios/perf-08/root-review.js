// Root-driven rendered review. Controlled HTTP counts, never an auth/SQL or latency claim.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { launchBrowser } from '../../../navigation/lib/browser.mjs'
import { VIEWPORTS, adminMode } from '../../../navigation/lib/config.mjs'
import { waitForStackSettled } from '../../../navigation/lib/freeze.mjs'
import { scenarios } from './messages.mjs'
import { canonicalRead, pathOf, reveal, targetId, targetRow, threadId, verifyMessageHistory } from './message-fixture.mjs'

const { values } = parseArgs({ options: {
  'base-url': { type: 'string' }, 'product-revision': { type: 'string' }, evidence: { type: 'string' },
} })
assert.ok(values['base-url'] && values['product-revision'] && isAbsolute(values.evidence ?? ''))
const evidence = resolve(values.evidence)
assert.ok(!evidence.replaceAll('\\', '/').includes('/.worktrees/'))
await mkdir(evidence, { recursive: true })
const baseURL = values['base-url']
const html = await fetch(baseURL).then(response => response.text())
assert.equal(html.includes('@vite/client'), adminMode() === 'dev', 'Review uses the explicitly retained build mode')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const report = { productRevision: values['product-revision'], evaluatorRevision: git('rev-parse', 'HEAD'),
  fixtureMode: 'mock-http', buildMode: adminMode(), timingAccepted: false, browser: '', cells: [] }
const browser = await launchBrowser()
report.browser = browser.version()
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
    const row = targetRow(page)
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
      const verify = async (stage, deleted = false) => {
        await verifyMessageHistory(page, fixture, stage, deleted)
        assert.equal(await fixture.composer.innerText(), draft, `${stage}: the unsent draft survives`)
        cell.historyCoverage = { prepared: fixture.historyCoverage, stages: fixture.historyChecks }
      }
      await verify('before')
      await reveal(page)
      await capture('before')
      await row.getByRole('button', { name: 'Edit message', exact: true }).click()
      await row.getByRole('textbox', { name: 'Edit message Markdown', exact: true }).fill('Root committed older edit')
      let canonical = canonicalRead(page)
      await row.getByRole('button', { name: 'Save', exact: true }).click()
      assert.equal((await canonical).status(), 200)
      await row.getByRole('textbox', { name: 'Edit message Markdown', exact: true }).waitFor({ state: 'hidden' })
      await row.getByText('Root committed older edit', { exact: true }).waitFor()
      await verify('edited')
      await capture('edited')
      await reveal(page)
      await row.getByRole('button', { name: 'Add emoji reaction', exact: true }).click()
      await page.getByPlaceholder('Search emojis', { exact: true }).fill('thumbs up')
      canonical = canonicalRead(page)
      await page.locator('button[data-unified="1f44d"]').click()
      assert.equal((await canonical).status(), 200)
      await row.getByRole('button', { name: 'Remove 👍 reaction', exact: true }).waitFor()
      await verify('reaction')
      await capture('reaction')
      const at = '2026-10-16T12:00:00.000Z'
      fixture.rows.set(targetId, { ...fixture.rows.get(targetId), content: 'Root external edit', editedAt: at })
      canonical = canonicalRead(page)
      fixture.emit({ type: 'event', event: 'message.updated', ts: at,
        data: { messageId: targetId, threadId, editedAt: at } })
      assert.equal((await canonical).status(), 200)
      await row.getByText('Root external edit', { exact: true }).waitFor()
      await verify('external')
      await capture('external')
      await reveal(page)
      await row.getByRole('button', { name: 'Delete message', exact: true }).click()
      canonical = canonicalRead(page)
      await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
      assert.equal((await canonical).status(), 200)
      await page.getByText('Message has been deleted', { exact: true }).waitFor()
      await verify('deleted', true)
      assert.equal(await row.count(), 0)
      assert.equal(await fixture.composer.innerText(), draft)
      assert.equal(fixture.calls.filter(call => call.method === 'GET'
        && call.path === `/api/threads/${threadId}/messages`).length, 0)
      cell.canonicalReads = fixture.calls.filter(call => call.method === 'GET'
        && call.path === `/api/threads/${threadId}/messages/${targetId}`).length
      assert.equal(cell.canonicalReads, 4)
      const storage = await page.evaluate(() => JSON.stringify([
        Object.values(localStorage), Object.values(sessionStorage),
      ]))
      for (const body of ['Root external edit', 'Root committed older edit', 'Performance history message']) {
        assert.equal(storage.includes(body), false, 'message bodies are not persisted')
      }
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

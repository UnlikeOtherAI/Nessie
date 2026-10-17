// Root-driven owning-surface review; controlled HTTP is not server authority proof.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { launchBrowser } from '../../../navigation/lib/browser.mjs'
import { REPO_ROOT, VIEWPORTS, adminMode } from '../../../navigation/lib/config.mjs'
import { waitForStackSettled } from '../../../navigation/lib/freeze.mjs'
import { RequestLedger } from '../../harness/request-ledger.mjs'
import { scenarios } from './system-agents.mjs'

const { values } = parseArgs({ options: {
  'base-url': { type: 'string' }, 'product-revision': { type: 'string' }, evidence: { type: 'string' },
} })
assert.ok(values['base-url'] && values['product-revision'] && isAbsolute(values.evidence ?? ''))
assert.notEqual(process.env.NAV_E2E_HEADED, '1', 'Review runs headlessly')
const evidence = resolve(values.evidence)
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'))
assert.ok(!evidence.replaceAll('\\', '/').includes('/.worktrees/'))
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }).trim()
assert.equal(git('status', '--porcelain'), '', 'Freeze a clean evaluator/source before review')
assert.equal(git('rev-parse', 'HEAD'), values['product-revision'], 'Review the current frozen source checkout')
const baseURL = values['base-url']
const html = await fetch(baseURL).then(response => {
  assert.equal(response.status, 200)
  return response.text()
})
assert.equal(html.includes('@vite/client'), adminMode() === 'dev', 'Use the explicitly retained build mode')
const sha256 = data => createHash('sha256').update(data).digest('hex')
const report = { schemaVersion: 1, fixtureMode: 'mock-http', buildMode: adminMode(),
  productRevision: values['product-revision'], evaluatorRevision: git('rev-parse', 'HEAD'),
  evaluatorTree: git('rev-parse', 'HEAD^{tree}'), servedHtmlSha256: sha256(html),
  timingAccepted: false, createdAt: new Date().toISOString(), browser: '', cells: [],
  limitations: [
    'Controlled HTTP and routed status frames; signed UOA/real-PG/internal voice have separate owner tests.',
    'Screenshot settling and capture occur inside this interaction. Counts are structural; no CPU/latency improvement claim.',
    'Git and HTML alone cannot prove output provenance; retain the server owner launch/freeze and served-asset receipts.',
    'Root must personally inspect these originals before marking their visual review complete.',
  ] }
await mkdir(evidence, { recursive: true })
const persist = () => writeFile(resolve(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`)
const browser = await launchBrowser()
report.browser = browser.version()
try {
  for (const scenario of scenarios) for (const viewport of ['desktop', 'phone']) {
    const { width, height, hasTouch } = VIEWPORTS[viewport]
    const context = await browser.newContext({ viewport: { width, height }, hasTouch,
      deviceScaleFactor: 2, locale: 'en-GB' })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(120_000)
    const cell = { scenario: scenario.id, viewport, status: 'running', captures: [],
      pageErrors: [], consoleErrors: [] }
    report.cells.push(cell)
    page.on('pageerror', error => cell.pageErrors.push(error.name))
    page.on('console', message => { if (message.type() === 'error') cell.consoleErrors.push(message.text()) })
    const ledger = new RequestLedger()
    const detach = ledger.attach(page)
    const expectedStages = scenario.id.includes('built-in')
      ? ['drawer', 'about', 'table', 'settings', 'instructions', 'reloaded']
      : ['mine', 'settings', 'instructions', 'reloaded', 'voice']
    try {
      const fixture = await scenario.prepare({ context, page, baseURL })
      fixture.onStage = async ({ page: current, name }) => {
        assert.equal(current, page)
        assert.equal(name, expectedStages[cell.captures.length], 'Capture every asserted stage in order')
        await waitForStackSettled(page)
        const dimensions = await page.evaluate(() => ({
          document: document.documentElement.scrollWidth, viewport: innerWidth,
        }))
        assert.ok(dimensions.document <= dimensions.viewport, `${name}: horizontal overflow`)
        const file = `${scenario.id}-${viewport}-${name}.png`
        await page.screenshot({ path: resolve(evidence, file), animations: 'disabled', fullPage: true })
        cell.captures.push({ name, file, sha256: sha256(await readFile(resolve(evidence, file))), dimensions })
        await persist()
      }
      await scenario.run({ page, context, baseURL, fixture, viewport, profile: 'standard' })
      assert.deepEqual(cell.captures.map(({ name }) => name), expectedStages)
      await scenario.finalize({ page, fixture, result: cell })
      assert.deepEqual(cell.pageErrors, [])
      assert.deepEqual(cell.consoleErrors, [])
      assert.equal(await page.getByRole('heading', { name: /^(Something went wrong|Nessie has been updated)$/ })
        .count(), 0)
      cell.status = 'passed'
    } catch (error) {
      cell.status = 'failed'
      cell.errorType = error.name
      cell.errorMessage = error.message // Synthetic HTTP only; no real credentials or user content.
      await page.screenshot({ path: resolve(evidence, `${scenario.id}-${viewport}-failure.png`),
        fullPage: true }).catch(() => {})
      process.exitCode = 1
    } finally {
      await detach()
      cell.requests = ledger.summary()
      cell.requestRecords = ledger.records
      await context.close()
      await persist()
    }
    console.log(`${scenario.id}/${viewport}: ${cell.status}; ${cell.captures.length} stages`)
  }
} finally { await browser.close(); await persist() }

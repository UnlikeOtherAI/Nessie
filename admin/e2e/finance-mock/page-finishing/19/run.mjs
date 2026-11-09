import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { startBusinessServer } from '../../implementation/business-server.mjs'
import { launchBrowser } from '../../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../../navigation/lib/config.mjs'

const base = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const phase = process.env.FINANCE_19_PHASE ?? 'after'
const before = phase === 'before'
const root = process.env.FINANCE_EVIDENCE_DIR
if (!root) throw new Error('Set FINANCE_EVIDENCE_DIR outside Git')
// One final invocation refreshes the immutable base, including horizontal table segments, before the clean final tree.
if (!before) execFileSync(process.execPath, [fileURLToPath(import.meta.url)], {
  env: { ...process.env, FINANCE_19_PHASE: 'before' }, stdio: 'inherit',
})
const output = resolve(root, phase)
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const revision = before ? base : git('rev-parse', 'HEAD')
const dirty = git('status', '--porcelain')
if (!before && dirty) throw new Error(`Final capture requires a clean tree: ${dirty}`)
const tree = git('rev-parse', `${revision}^{tree}`)
const assignment = JSON.parse(await readFile(resolve(REPO_ROOT,
  'docs/testing/finance-mock/completeness-20261107/layout/assignments.json'), 'utf8')).groups.find(x => x.id === '19')
const receipts = [], inspections = [], errors = [], requests = [], immutableSources = {}
await mkdir(output, { recursive: true })
const server = await startBusinessServer({ cacheName: `finishing-19-${phase}`,
  plugins: before ? [{ name: 'group-19-exact-base-receipt', enforce: 'pre', load(id) {
    const path = id.split('?')[0].replaceAll('\\', '/').replace(`${REPO_ROOT.replaceAll('\\', '/')}/`, '')
    if (path.startsWith('admin/src/components/features/finance/') && /\.tsx?$/.test(path)
      || /^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path)) {
      const source = execFileSync('git', ['show', `${base}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' })
      immutableSources[path] = createHash('sha256').update(source).digest('hex')
      return source
    }
  } }] : [],
  immutableRevision: before ? base : undefined })
let browser
try {
  const response = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.equal(response.status, 200)
  assert.match(await response.text(), /@vite\/client/)
  console.log(`Verified Vite HTTP/@vite/client on ${ADMIN_URL}; ${phase} ${revision}`)
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    let page
    const createCasePage = async () => {
      if (page) await page.close()
      page = await context.newPage()
      page.on('dialog', dialog => { void (dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss()) })
      page.setDefaultTimeout(15000)
      page.on('pageerror', error => errors.push(String(error)))
      page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    }
    const screen = id => page.locator(`[data-finance-screen="${id}"]:not([inert] [data-finance-screen])`).last()
    const wait = async id => {
      await screen(id).waitFor()
      await screen(id).getByText('Loading page…', { exact: true }).waitFor({ state: 'hidden' })
      await page.evaluate(() => document.fonts.ready)
      await page.evaluate(async () => (await import('/src/navigation/transition-state.ts')).whenStackSettled())
    }
    const start = async id => {
      await createCasePage()
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}&assistant=1`,
        { waitUntil: 'domcontentloaded', timeout: 120000 })
      await wait(id)
    }
    const click = async (name, id) => {
      await page.getByRole('button', { name, exact: true }).click()
      if (id) await wait(id)
    }
    const row = async name => page.getByRole('button').filter({ hasText: name }).first().click()
    const capture = async name => {
      await page.mouse.move(0, 0)
      await page.evaluate(async () => {
        await document.fonts.ready
        await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity)
          .map(a => a.finished.catch(() => {})))
      })
      const scroller = page.getByRole('dialog').count().then(n => n
        ? page.getByRole('dialog').locator('.overflow-y-auto') : page.locator('.admin-page-body'))
      const scrollNodes = await scroller
      const segments = await scrollNodes.evaluateAll(nodes => nodes.filter(n => n.clientHeight > 0)
        .map(n => ({ height: n.clientHeight, scroll: n.scrollHeight })))
      const count = Math.max(1, ...segments.map(x => Math.ceil(x.scroll / Math.max(1, x.height))))
      const files = []
      for (let i = 0; i < count; i++) {
        await scrollNodes.evaluateAll((nodes, i) => nodes.forEach(n => { n.scrollTop = i * n.clientHeight }), i)
        const file = `${name}-${width}-${i}.png`
        await page.screenshot({ path: resolve(output, file), animations: 'disabled' })
        files.push(file)
        const tables = page.locator('.admin-expandable-table__viewport')
        for (let table = 0; table < await tables.count(); table++) {
          const viewport = tables.nth(table)
          const bounds = await viewport.evaluate(n => ({ width: n.clientWidth, scroll: n.scrollWidth }))
          for (let x = 1; x < Math.ceil(bounds.scroll / Math.max(1, bounds.width)); x++) {
            await viewport.evaluate((n, x) => { n.scrollLeft = x * n.clientWidth }, x)
            const file = `${name}-${width}-${i}-table${table}-x${x}.png`
            await page.screenshot({ path: resolve(output, file), animations: 'disabled' })
            files.push(file)
          }
          await viewport.evaluate(n => { n.scrollLeft = 0 })
        }
      }
      await scrollNodes.evaluateAll(nodes => nodes.forEach(n => { n.scrollTop = 0 }))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name)
      const text = await page.locator('body').innerText()
      const duplicates = await page.evaluate(() => {
        const ids = [...document.querySelectorAll('[id]')].map(n => n.id)
        return ids.filter((id, index) => ids.indexOf(id) !== index)
      })
      assert.deepEqual(duplicates, [], `${name}: duplicate field/chrome IDs`)
      receipts.push({ name, width, files, text, segments })
      console.log(`${phase} ${width} ${name}: ${files.length} captures`)
    }
    // Inspect every assigned current composition; capture only states this family changes.
    for (const id of before ? [] : assignment.ids) {
      await start(id)
      const surface = await page.getByRole('dialog').count() ? page.getByRole('dialog') : screen(id)
      const content = await surface.innerText()
      const controls = await surface.locator('input,select,textarea,button').evaluateAll(nodes => nodes.map(n => ({
        tag: n.tagName, label: n.getAttribute('aria-label') ?? n.labels?.[0]?.textContent ?? n.textContent,
        id: n.id, value: n.value, width: n.getBoundingClientRect().width, height: n.getBoundingClientRect().height,
      })))
      inspections.push({ id, width, text: content, controls })
    }
    if (!before) console.log(`Inspected all ${assignment.ids.length} assigned compositions at ${width}px`)
    await start('preferences')
    const invoke = (name, input = {}) => page.evaluate(async ([name, input]) => {
      const tool = window.__financeNativeTools.get(`nessie_site_agent.${name}`)
      return tool.execute(input, { signal: new AbortController().signal })
    }, [name, input])
    const inspect = async () => {
      await page.waitForFunction(() => window.__financeNativeTools?.has('nessie_site_agent.page_inspect'))
      const result = await invoke('page_inspect')
      assert.equal(result.status, 'observed', JSON.stringify(result))
      return result.value
    }
    await row('Connections'); await wait('connections'); await capture('connections')
    if (!before) assert.equal(await page.getByText('Existing Nessie connection surface.', { exact: false }).count(), 0)
    await start('preferences')
    await row('Categories and tags'); await wait('categories')
    await page.getByRole('tab', { name: 'Tags', exact: true }).click(); await wait('tags')
    await capture('tags-list')
    if (before) {
      await page.getByRole('textbox', { name: 'New tag', exact: true }).fill('')
      await click('Save tag', 'tags'); await capture('tags-invalid')
      await page.getByRole('textbox', { name: 'New tag', exact: true }).fill('Research expenses')
      await click('Save tag', 'tags_saved')
      await click('Back to tags', 'tags'); await capture('tags-added')
    } else {
      await click('New tag')
      await page.getByRole('dialog', { name: 'New tag', exact: true }).waitFor()
      const observed = await inspect()
      assert.ok(observed.controls.some(control => control.name === 'New tag' && control.operations.includes('fill')))
      assert.equal(observed.controls.some(control => control.name === 'Ask agent to organise tags'), false)
      await capture('tag-create')
      assert.equal(await page.locator('[data-finance-screen="tags"]').evaluate(n => n.inert), true)
      await page.getByRole('textbox', { name: 'New tag', exact: true }).fill('')
      await click('Save tag'); await page.getByText('Enter a name before saving.', { exact: true }).waitFor()
      await capture('tags-invalid')
      await page.getByRole('textbox', { name: 'New tag', exact: true }).fill('Discarded tag')
      await click('Cancel')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      assert.equal(await page.getByText('Discarded tag', { exact: true }).count(), 0)
      assert.equal(await page.getByRole('button', { name: 'New tag', exact: true }).evaluate(n => n === document.activeElement), true)
      await click('New tag'); await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      await click('New tag')
      assert.equal((await invoke('page_back')).status, 'dispatched')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      assert.equal(await page.locator('[data-finance-screen="tags"]').evaluate(n => n.inert), false)
      await click('New tag')
      await page.getByRole('textbox', { name: 'New tag', exact: true }).fill('Research expenses')
      await click('Save tag', 'tags_saved')
      await click('Back to tags', 'tags')
      await page.getByText('Research expenses', { exact: true }).waitFor()
      await capture('tags-added')
      await click('New tag')
      await page.getByRole('textbox', { name: 'New tag', exact: true }).fill('Retired team draft')
      await page.evaluate(() => window.__financeFixtureRetireTeam())
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      assert.equal(await page.getByText('Retired team draft', { exact: true }).count(), 0)
    }
    for (const [name, label, id] of [['balances', 'Account balances', 'report_balances'],
      ['activity', 'View activity heatmap', 'report_activity']]) {
      await start('reports'); await row(label); await wait(id); await capture(name)
    }
    // Series None and the existing Account/Tag series share saved immutable analysis data.
    for (const kind of ['Bar', 'Line', 'Pie']) {
      await start('reports'); await row('Custom analysis'); await wait('analysis')
      await click('New analysis', 'analysis_new')
      await page.getByLabel('Name', { exact: true }).fill('Spending by supplier')
      await page.getByLabel('From', { exact: true }).fill('2026-11-01')
      await page.getByLabel('To', { exact: true }).fill('2026-11-04')
      await page.getByLabel('Group by', { exact: true }).selectOption('Supplier')
      await page.getByLabel('Series', { exact: true }).selectOption('None')
      await page.getByLabel('Category', { exact: true }).selectOption('All categories')
      await page.getByLabel('Chart type', { exact: true }).selectOption(kind)
      await click('Preview chart', 'analysis_chart'); await capture(`analysis-none-${kind.toLowerCase()}`)
      if (kind === 'Bar') {
        await click('Inspect source transactions', 'analysis_sources'); await capture('analysis-sources')
        await click('Back to analysis', 'analysis_chart')
      }
      if (!before) {
        assert.equal(await page.getByRole('columnheader', { name: 'None', exact: true }).count(), 0)
        assert.equal(await page.locator('.recharts-legend-wrapper').count(), kind === 'Pie' ? 1 : 0)
        if (kind === 'Pie') assert.doesNotMatch(await page.locator('.recharts-legend-wrapper').innerText(), /·\s*—/)
        await click('Save analysis', 'analysis'); await row('Spending by supplier'); await wait('analysis_chart')
        assert.equal(await page.getByRole('columnheader', { name: 'None', exact: true }).count(), 0)
        await click('Edit analysis', 'analysis_new')
        await page.getByLabel('Series', { exact: true }).selectOption('Account')
        await click('Preview chart', 'analysis_chart')
        assert.ok(await page.getByRole('columnheader', { name: 'Account', exact: true, includeHidden: true }).count())
        assert.ok(await page.locator('.recharts-legend-wrapper').count())
        await click('Cancel', 'analysis')
      }
    }
    for (const series of ['Account', 'Tag']) {
      await start('analysis'); await click('New analysis', 'analysis_new')
      await page.getByLabel('Series', { exact: true }).selectOption(series)
      await click('Preview chart', 'analysis_chart'); await capture(`analysis-series-${series.toLowerCase()}`)
      if (!before) assert.ok(await page.locator('.recharts-legend-wrapper').count())
    }
    await start('reports'); await row('Custom analysis'); await wait('analysis'); await click('New analysis', 'analysis_new')
    await page.getByLabel('Measure', { exact: true }).selectOption('Transaction count')
    await page.getByLabel('Series', { exact: true }).selectOption('None')
    await click('Preview chart', 'analysis_chart'); await capture('analysis-count')
    if (!before) assert.equal(await page.getByRole('columnheader',
      { name: 'Currency', exact: true, includeHidden: true }).count(), 0)
    await context.close()
  }
  assert.deepEqual(errors, [], 'Runtime errors')
  assert.deepEqual(requests, [], 'Finance API requests')
} finally {
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify({ phase, revision, tree, dirtyAtStart: dirty,
    host: process.env.COMPUTERNAME, immutableSources, receipts, inspections, errors, requests }, null, 2))
  await browser?.close()
  await server.close()
}

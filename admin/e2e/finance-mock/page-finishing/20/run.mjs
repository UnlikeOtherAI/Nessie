import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { ADMIN_URL, REPO_ROOT } from '../../../navigation/lib/config.mjs'
import { launchBrowser } from '../../../navigation/lib/browser.mjs'
import { startBusinessServer } from '../../implementation/business-server.mjs'
import { exerciseCompactScenarios } from './tasks.mjs'

const requiredBase = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const mode = process.env.FINANCE_FINISHING_MODE ?? 'after'
const output = process.env.FINANCE_EVIDENCE_DIR
assert.ok(output && !resolve(output).startsWith(REPO_ROOT), 'Evidence must live outside Git')
const checkoutHead = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const revision = mode === 'before' ? requiredBase : checkoutHead
const tree = execFileSync('git', ['rev-parse', `${revision}^{tree}`], { encoding: 'utf8' }).trim()
const status = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()
const productDiff = execFileSync('git', ['diff', '--name-only', requiredBase, '--', 'admin/src'],
  { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean)
const pinnedPath = path => /^admin\/src\/components\/features\/finance\/.*\.(?:tsx?|json)$/.test(path)
  || /^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path)
  || ['admin/src/pages/FinancePage.tsx', 'admin/src/navigation/finance-surfaces.ts',
    'admin/src/lib/upload-xhr.ts', 'admin/src/lib/format-bytes.ts'].includes(path)
assert.ok(productDiff.every(pinnedPath),
  'The immutable fixture must cover every changed product input')
const pinnedModules = new Map()
const immutableModules = { name: 'group-20-verified-base', enforce: 'pre', load(id) {
  const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
  if (!pinnedPath(path)) return
  if (!pinnedModules.has(path)) {
    const source = execFileSync('git', ['show', `${requiredBase}:${path}`],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    pinnedModules.set(path, { source, sha256: createHash('sha256').update(source).digest('hex') })
  }
  return pinnedModules.get(path).source
} }
const assigned = JSON.parse(await readFile(resolve(REPO_ROOT,
  'docs/testing/finance-mock/completeness-20261107/layout/assignments.json'))).groups.find(group => group.id === '20').ids
const captures = [], flows = [], inspection = [], errors = [], financeRequests = []
let sourceInspection
await mkdir(output, { recursive: true })
let server, browser, page
try {
  server = await startBusinessServer({ cacheName: `finishing-20-${mode}`,
    ...mode === 'before' ? { immutableRevision: requiredBase, plugins: [immutableModules] } : {} })
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/entry.html`)
  assert.equal(health.status, 200)
  assert.match(await health.text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', acceptDownloads: true })
    page = await context.newPage()
    page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(120000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => { if (/\/api\//.test(request.url())) financeRequests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]:not([inert] *)`).filter({ visible: true })
    const wait = async id => {
      await screen(id).waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
      await page.evaluate(() => document.fonts.ready)
      await page.evaluate(async () => {
        await (await import('/src/navigation/transition-state.ts')).whenStackSettled()
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })
    }
    const click = async name => page.getByRole('button', { name, exact: true }).click()
    const node = id => page.locator(`[data-finance-node="${id}"]:not([inert] *)`)
    const close = async () => mode === 'before'
      ? page.getByRole('button', { name: /^Back/ }).first().click()
      : page.getByRole('dialog').last().getByRole('button', { name: 'Close', exact: true }).click()
    const snapshot = () => page.evaluate(async () => {
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      let data
      updateFinanceMock(current => { data = structuredClone(current); return current })
      return data
    })
    const capture = async (name, id) => {
      await wait(id); await page.mouse.move(0, 0)
      await page.evaluate(async () => (await import('/src/navigation/transition-state.ts')).whenStackSettled())
      const scroller = page.getByRole('dialog').count().then(count => count
        ? page.getByRole('dialog').last().locator('.overflow-y-auto').first() : page.locator('.admin-page-body').last())
      const body = await scroller
      const dimensions = await body.evaluate(element => ({ height: element.clientHeight, total: element.scrollHeight }))
      for (let y = 0, segment = 0; ; segment++) {
        await body.evaluate((element, top) => { element.scrollTop = top }, y)
        const path = resolve(output, `${name}-${width}-${segment}.png`)
        await page.screenshot({ path, animations: 'disabled' })
        captures.push({ name, id, width, segment, y, ...dimensions, path,
          sha256: createHash('sha256').update(await readFile(path)).digest('hex') })
        if (y >= dimensions.total - dimensions.height) break
        y = Math.min(y + dimensions.height - 40, dimensions.total - dimensions.height)
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, name)
      await body.evaluate(element => { element.scrollTop = 0 })
    }
    const menu = async name => {
      if (width === 390 && !await page.getByRole('navigation', { name: 'Finance', exact: true }).isVisible()) {
        await click('Finance menu')
      }
      await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name, exact: true }).click()
    }
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/entry.html`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('navigation', { name: 'Main navigation', exact: true })
      .getByRole(width === 1280 ? 'link' : 'button', { name: 'Finance', exact: true }).click()
    if (width === 390) await page.getByRole('navigation', { name: 'Finance', exact: true })
      .getByRole('link', { name: 'Overview', exact: true }).click()
    await wait('overview')
    // Ordinary contextual doorway; actor selection remains inside the existing task dialog.
    await menu('Preferences'); await wait('preferences')
    await page.getByRole('button', { name: /Agent access/ }).click(); await wait('agent_access')
    await click('Open conversation'); await wait('agent_request')
    await page.getByLabel('Message', { exact: true }).fill('  Vysvětli moje výdaje, pls?\nKeep this exact request.  ')
    const original = await snapshot()
    await click('Change agent'); await wait('agent_picker'); await capture('picker-cfo', 'agent_picker')
    assert.equal(await node('section_2497').locator('[aria-hidden="true"]').filter({ hasText: 'CFO' }).count(), mode === 'after' ? 1 : 0)
    assert.equal(await node('section_2503').locator('[aria-hidden="true"]').filter({ hasText: 'PA' }).count(), mode === 'after' ? 1 : 0)
    await close(); await wait('agent_request')
    assert.equal((await snapshot()).records.agents.actor, original.records.agents.actor)
    assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), original.records.agents.conversations.CFO.draft)
    await click('Change agent'); await wait('agent_picker')
    await page.evaluate(() => window.__fixtureHistoryBack()); await wait('agent_request')
    assert.equal((await snapshot()).records.agents.actor, original.records.agents.actor)
    await click('Change agent'); await wait('agent_picker'); await node('section_2503').click(); await wait('agent_personal')
    assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), original.records.agents.conversations.CFO.draft)
    await page.getByLabel('Message', { exact: true }).fill('')
    await click('Record request'); await page.getByRole('alert').waitFor()
    await page.getByLabel('Message', { exact: true }).fill(' PA: zachovej text i vlastní přístup. ')
    await click('Record request'); await wait('agent_received')
    assert.match(await screen('agent_received').innerText(), /Personal assistant/)
    await click('Continue conversation'); await wait('agent_personal')
    await click('Change agent'); await wait('agent_picker'); await capture('picker-personal', 'agent_picker')
    if (mode === 'after') await page.keyboard.press('Escape')
    else await close()
    await wait('agent_personal')
    assert.equal((await snapshot()).records.agents.actor, 'Personal assistant')
    await click('Change agent'); await wait('agent_picker'); await node('section_2497').click(); await wait('agent_request')
    assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), ' PA: zachovej text i vlastní přístup. ')
    flows.push({ width, name: 'picker ordinary doorway, Close, Escape, both actor handoffs, invalid and retained messages' })
    await menu('Receipts'); await wait('receipts'); await click('Select receipts'); await wait('receipt_bulk')
    await page.getByRole('checkbox', { name: /OfficeLab/ }).first().check()
    await page.getByRole('checkbox', { name: /Eurotrain/ }).check()
    await page.getByRole('checkbox', { name: /Harbour Cafe/ }).uncheck()
    await page.getByRole('button', { name: mode === 'before' ? /^Ask agent about these/
      : 'Ask about selected receipts', exact: mode !== 'before' }).click(); await wait('agent_review')
    await click('Continue conversation'); await wait('agent_request')
    await click('Request a file'); await wait('agent_export'); await capture('export-editor', 'agent_export')
    await page.getByLabel('File format', { exact: true }).selectOption('XLSX')
    await click('Create file'); await wait('agent_export'); await page.getByRole('alert').waitFor()
    await capture('export-invalid', 'agent_export')
    assert.equal(Object.keys((await snapshot()).records.agents.exports).length, 0)
    await click('Cancel'); await wait('agent_request')
    await click('Request a file'); await wait('agent_export')
    await page.getByLabel('File format', { exact: true }).selectOption('CSV')
    await page.getByRole('dialog').getByLabel('Records', { exact: true }).selectOption('Only my selected receipts')
    await click('Create file'); await wait('agent_export_done'); await click('Preview file'); await wait('agent_file')
    await capture('receipt-preview', 'agent_file')
    const align = await screen('agent_file').locator('thead th').evaluateAll(cells => cells.map(cell => ({
      text: cell.textContent, align: getComputedStyle(cell).textAlign })))
    if (width === 1280 && mode === 'after') for (const label of ['Net', 'Tax', 'Total']) {
      assert.equal(align.find(cell => cell.text === label)?.align, 'right')
    }
    const selected = (await snapshot()).records.agents.selectedExportId
    const pending = page.waitForEvent('download'); await click('Download file'); const file = await pending
    const path = resolve(output, `receipts-${width}.csv`); await file.saveAs(path)
    assert.match(await readFile(path, 'utf8'), /OfficeLab/)
    assert.equal((await snapshot()).records.agents.selectedExportId, selected)
    await wait('agent_file_downloaded')
    await menu('Reports'); await wait('reports')
    await page.getByLabel('From', { exact: true }).fill('2026-11-01')
    await page.getByLabel('To', { exact: true }).fill('2026-11-04')
    await click('Ask agent for a report or export'); await wait('agent_export')
    await page.getByRole('dialog').getByLabel('Records', { exact: true }).selectOption('Current report')
    await page.getByLabel('File format', { exact: true }).selectOption('JSON')
    await click('Create file'); await wait('agent_export_done'); await click('Preview file'); await wait('agent_file')
    await capture('report-preview', 'agent_file')
    if (width === 1280 && mode === 'after') assert.deepEqual(await screen('agent_file').locator('thead th')
      .evaluateAll(cells => cells.map(cell => getComputedStyle(cell).textAlign)), ['left', 'left', 'right', 'right'])
    const jsonPending = page.waitForEvent('download'); await click('Download file'); const jsonFile = await jsonPending
    const jsonPath = resolve(output, `report-${width}.json`); await jsonFile.saveAs(jsonPath)
    assert.equal(JSON.parse(await readFile(jsonPath, 'utf8')).kind, 'report')
    await wait('agent_file_downloaded')
    flows.push({ width, name: 'export unsupported format recovery, Cancel/reopen, real receipt CSV/report JSON bytes and stable file ID' })
    await exerciseCompactScenarios({ page, width, mode, wait, click, node, menu, capture, close, snapshot, flows })
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?assistant=1&screen=agent_request`, { waitUntil: 'domcontentloaded' })
    await wait('agent_request'); await click('Change agent'); await wait('agent_picker')
    const inventory = await page.evaluate(async () => {
      const tool = window.__financeNativeTools.get('nessie_site_agent.page_inspect')
      return tool.execute({ limit: 100 }, { signal: new AbortController().signal })
    })
    assert.match(JSON.stringify(inventory), /CFO/)
    assert.match(JSON.stringify(inventory), /Personal assistant/)
    assert.equal(await page.locator('[data-finance-background="agent_request"][inert]').count(), mode === 'after' ? 1 : 0)
    await close(); await wait('agent_request')
    await click('Assistant'); await page.getByTestId('help-rail').filter({ visible: true }).waitFor()
    await page.evaluate(() => window.__fixtureHistoryBack()); await wait('agent_request')
    flows.push({ width, name: 'picker real WebMCP inventory, inert background and existing shared Help/assistant', inventory })
    if (!sourceInspection) sourceInspection = await page.evaluate(async ids => {
      const { initialFinanceRecords } = await import('/src/components/features/finance/finance-records.ts')
      const { projectFinanceRecords } = await import('/src/components/features/finance/finance-record-presentation.ts')
      const { financeInventory } = await import('/src/components/features/finance/finance-inventory.ts')
      const { financePresentation } = await import('/src/components/features/finance/mock-presentation.ts')
      const { default: desktop } = await import('/src/components/features/finance/data/desktop.json')
      const { default: mobile } = await import('/src/components/features/finance/data/mobile.json')
      const { default: manifest } = await import('/src/components/features/finance/data/manifest.json')
      const { beginAgentReceiptReview } = await import('/src/components/features/finance/agent-receipt-review.ts')
      const { captureFinanceExport } = await import('/src/components/features/finance/agent-export-model.ts')
      const session = { state: manifest.defaults, fields: {}, savedFields: {}, records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' }
      session.records.agents.access.CFO.tools = true
      const review = beginAgentReceiptReview(session, true)
      const file = captureFinanceExport(session).session
      return [false, true].flatMap(phone => {
        const screens = financeInventory(desktop, phone ? mobile : undefined)
        return ids.map(id => {
          const current = ['agent_review', 'agent_review_queue', 'agent_result'].includes(id) ? review
            : ['agent_file', 'agent_file_downloaded', 'agent_export_done', 'agent_export_running', 'agent_export_failed'].includes(id) ? file : session
          const projected = projectFinanceRecords(screens[`${phone ? 'm_' : ''}${id}`], id, current, screens)
          return { id, phone, content: financePresentation(projected).content }
        })
      })
    }, assigned)
    // Inspect unchanged assigned pages without capturing unchanged screenshots.
    for (const id of assigned) {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?assistant=1&screen=${id}`, { waitUntil: 'domcontentloaded' })
      const active = page.locator('[data-finance-screen]:not([inert] *)').filter({ visible: true })
      await active.last().waitFor()
      await page.getByRole('status').filter({ hasText: 'Loading page' }).waitFor({ state: 'detached' })
      inspection.push({ id, width, actual: await active.last().getAttribute('data-finance-screen'),
        text: await active.last().innerText(),
        overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
        dialogs: await page.getByRole('dialog').count(), fields: await active.last().locator('input,select,textarea').count() })
    }
    await context.close()
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(financeRequests.filter(url => /\/api\/.*finance/.test(url)), [])
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify({ requiredBase, checkoutHead, revision, tree, status, mode,
    productDiff, pinnedModules: Object.fromEntries([...pinnedModules].map(([path, module]) => [path, module.sha256])),
    unloadedChangedPaths: productDiff.filter(path => !pinnedModules.has(path)),
    captures, flows, inspection, sourceInspection, errors, financeRequests }, null, 2))
  console.log(JSON.stringify({ mode, revision, captures: captures.length,
    flows: flows.length, inspected: inspection.length }))
} catch (error) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {})
    await writeFile(resolve(output, 'failure.txt'), `${error.stack}\n${await page.locator('body').innerText()}`).catch(() => {})
  }
  throw error
} finally { await browser?.close(); await server?.close() }

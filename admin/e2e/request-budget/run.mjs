import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hostname } from 'node:os'
import { prepare, command } from './stack.mjs'
import { observe as observeRequests, settle, summarize } from './measure.mjs'

const runs = Number(process.env.REQUEST_BUDGET_RUNS ?? 1)
if (!Number.isSafeInteger(runs) || runs < 1) throw new Error('REQUEST_BUDGET_RUNS must be a positive integer')
const stack = await prepare()
const evidence = { host: hostname(),
  databaseTransport: stack.databaseTransport,
  uoa: 'NOT MEASURED: local install with no identity provider', runs: [] }
let api, admin, browser, model
let stopProcess = async () => {}
try {
  const servers = await import('../navigation/lib/servers.mjs')
  stopProcess = servers.stopProcess
  const { assertFreshServersAvailable, startApi, startAdmin } = servers
  const { launchBrowser } = await import('../navigation/lib/browser.mjs')
  const { ADMIN_URL, API_URL } = await import('../navigation/lib/config.mjs')
  const observe = page => observeRequests(page, [ADMIN_URL, API_URL])
  const { seed } = await import('./seed.mjs')
  const { openModel } = await import('../agent-store-real/model.mjs')
  const budgets = JSON.parse(await readFile(new URL('./budgets.json', import.meta.url), 'utf8'))
  if (budgets.version !== 1 || !Array.isArray(budgets.pages) || !budgets.pages.length) {
    throw new Error('Expected a nonempty version 1 budget manifest')
  }
  evidence.revision = await command('git', ['rev-parse', 'HEAD'])
  console.log(`Database transport: ${stack.databaseTransport}`)
  await assertFreshServersAvailable()
  model = await openModel()
  Object.assign(process.env, { LEDGER_PUBLIC_URL: model.url, NESSIE_MODEL_BASE_URL: model.url,
    NESSIE_MODEL_NAME: 'store-source', NESSIE_ADMIN_ORIGIN: ADMIN_URL })
  api = await startApi({ reuseExisting: false })
  const { token: fixtureToken, ...seedFacts } = await seed(api)
  evidence.seed = seedFacts
  admin = await startAdmin({ reuseExisting: false })
  const html = await (await fetch(ADMIN_URL)).text()
  if (html.includes('/@vite/client')) throw new Error('Refusing a development admin build')
  browser = await launchBrowser()
  for (let run = 1; run <= runs; run++) {
    const rows = []
    evidence.runs.push(rows)
    let context, page
    const fresh = async () => {
      await context?.close()
      context = await browser.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 900 } })
      await context.addInitScript(token => localStorage.setItem('nessie.admin.token', token), fixtureToken)
      page = await context.newPage()
      page.setDefaultTimeout(45000)
      page.setDefaultNavigationTimeout(120000)
    }
    try {
      for (const budget of budgets.pages) {
        if (budget.kind === 'cold') await fresh()
        if (budget.kind === 'tab') {
          await fresh()
          const preparation = observe(page)
          await page.goto(`${ADMIN_URL}/admin/agents/${evidence.seed.agentId}`)
          await page.getByTestId('agent-tab-about').waitFor()
          await settle(preparation.records)
          preparation.close()
        }
        const meter = observe(page)
        let idleWindow
        const included = record => !idleWindow ||
          (record.startedEpochMs >= idleWindow.start && record.startedEpochMs < idleWindow.end)
        try {
          if (budget.kind === 'cold') {
            await page.goto(`${ADMIN_URL}${budget.path.replace(':id', evidence.seed.agentId)}`)
            await page.locator(budget.ready).first().waitFor()
          } else if (budget.kind === 'tab') {
            await page.getByRole('tab', { name: budget.label, exact: true }).click()
            await page.waitForURL(url => url.searchParams.get('tab') === budget.tab)
            await page.locator(budget.ready).first().waitFor()
          } else if (budget.kind === 'idle') {
            const start = Date.now()
            idleWindow = { start, end: start + budget.durationMs }
            await new Promise(resolve => setTimeout(resolve, budget.durationMs))
          } else throw new Error(`Unknown budget kind: ${budget.kind}`)
          await settle(meter.records, 15000, included)
          const records = meter.records.filter(included)
          rows.push({ ...summarize(budget.id, records, budget), records })
        } catch (error) {
          const records = meter.records.filter(included)
          rows.push({ ...summarize(budget.id, records, budget), records,
            passed: false, error: String(error) })
          await page.screenshot({ path: join(stack.scratch, `failure-${run}-${budget.id}.png`) }).catch(() => {})
        } finally { meter.close() }
        if (budget.kind === 'tab' && !rows.at(-1).error) {
          const leaving = observe(page)
          await page.getByRole('tab', { name: 'About', exact: true }).click()
          await settle(leaving.records)
          leaving.close()
          const returning = observe(page)
          await page.getByRole('tab', { name: budget.label, exact: true }).click()
          await page.locator(budget.ready).first().waitFor()
          await settle(returning.records)
          returning.close()
          rows.push({ ...summarize(`${budget.id} return`, returning.records,
            { maxRequests: budget.maxReturnRequests }), records: returning.records })
        }
      }
    } finally { await context?.close() }
    console.log(`Run ${run}; UOA round trips NOT MEASURED (no identity provider)`)
    console.table(rows.map(({ id, requests, budget, repeats, images, streams,
      dbOperations, maxRequestMs, passed }) => ({
      page: id, API: requests, budget, repeats: repeats.length,
      images, streams, dbOperations, maxRequestMs, 'timings include': stack.databaseTransport,
      result: passed ? 'PASS' : 'FAIL' })))
    for (const row of rows) for (const [key, count] of row.repeats) console.log(`${row.id}: ${count}x ${key}`)
  }
  if (evidence.runs.flat().some(row => !row.passed)) process.exitCode = 1
} catch (error) {
  evidence.error = error.stack ?? String(error)
  console.error(error)
  process.exitCode = 1
} finally {
  const cleanupErrors = []
  const resources = [
    ['browser', () => browser?.close()],
    ['preview', () => stopProcess(admin)],
    ['API', () => stopProcess(api)],
    ['model fixture', () => model?.close()],
    ['database/uploads', () => stack.cleanup()],
  ]
  for (const [label, close] of resources) {
    try { await close() } catch (error) {
      cleanupErrors.push(`${label}: ${error}`)
      console.error(`Cleanup failed (${label}): ${error}`)
      process.exitCode = 1
    }
  }
  if (cleanupErrors.length) evidence.cleanupErrors = cleanupErrors
  for (const server of [api, admin].filter(Boolean)) {
    await writeFile(join(stack.scratch, `${server.label}.log`), server.output())
  }
  await writeFile(join(stack.scratch, 'result.json'), JSON.stringify(evidence, null, 2))
  console.log(`request-budget evidence: ${stack.scratch}`)
}

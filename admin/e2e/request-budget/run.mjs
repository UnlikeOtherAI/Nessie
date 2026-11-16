import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { prepare, command } from './stack.mjs'
import { observe, settle, summarize } from './measure.mjs'

const stack = await prepare()
const { assertFreshServersAvailable, startApi, startAdmin, stopProcess } = await import('../navigation/lib/servers.mjs')
const { launchBrowser } = await import('../navigation/lib/browser.mjs')
const { ADMIN_URL } = await import('../navigation/lib/config.mjs')
const { seed } = await import('./seed.mjs')
const budgets = JSON.parse(await readFile(new URL('./budgets.json', import.meta.url), 'utf8'))
const evidence = { revision: await command('git', ['rev-parse', 'HEAD']), host: 'Minis',
  uoa: 'NOT MEASURED: local install with no identity provider', runs: [] }
let api, admin, browser
try {
  await assertFreshServersAvailable()
  api = await startApi({ reuseExisting: false })
  evidence.seed = await seed(api)
  admin = await startAdmin({ reuseExisting: false })
  const html = await (await fetch(ADMIN_URL)).text()
  if (html.includes('/@vite/client')) throw new Error('Refusing a development admin build')
  browser = await launchBrowser()
  for (let run = 1; run <= Number(process.env.REQUEST_BUDGET_RUNS ?? 1); run++) {
    const rows = []
    let context, page
    const fresh = async () => {
      await context?.close()
      context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
      await context.addInitScript(token => localStorage.setItem('nessie.admin.token', token), evidence.seed.token)
      page = await context.newPage()
      page.setDefaultTimeout(45000)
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
        try {
          if (budget.kind === 'cold') {
            await page.goto(`${ADMIN_URL}${budget.path.replace(':id', evidence.seed.agentId)}`)
            await page.locator(budget.ready).first().waitFor()
          } else if (budget.kind === 'tab') {
            await page.getByRole('tab', { name: budget.label, exact: true }).click()
            await page.waitForURL(url => url.searchParams.get('tab') === budget.tab)
          } else if (budget.kind === 'idle') {
            await new Promise(resolve => setTimeout(resolve, budget.durationMs))
          } else throw new Error(`Unknown budget kind: ${budget.kind}`)
          await settle(meter.records)
          rows.push({ ...summarize(budget.id, meter.records, budget), records: meter.records })
        } finally { meter.close() }
        if (budget.kind === 'tab') {
          const leaving = observe(page)
          await page.getByRole('tab', { name: 'About', exact: true }).click()
          await settle(leaving.records)
          leaving.close()
          const returning = observe(page)
          await page.getByRole('tab', { name: budget.label, exact: true }).click()
          await settle(returning.records)
          returning.close()
          rows.push({ ...summarize(`${budget.id} return`, returning.records,
            { maxRequests: budget.maxReturnRequests }), records: returning.records })
        }
      }
    } finally { await context?.close() }
    evidence.runs.push(rows)
    console.log(`Run ${run}; UOA round trips NOT MEASURED (no identity provider)`)
    console.table(rows.map(({ id, requests, budget, repeats, images, streams, passed }) => ({
      page: id, API: requests, budget, repeats: repeats.map(([key, n]) => `${n}x ${key}`).join('; '),
      images, streams, result: passed ? 'PASS' : 'FAIL' })))
  }
  if (evidence.runs.flat().some(row => !row.passed)) process.exitCode = 1
} catch (error) {
  evidence.error = error.stack ?? String(error)
  console.error(error)
  process.exitCode = 1
} finally {
  await browser?.close()
  await stopProcess(admin)
  await stopProcess(api)
  for (const server of [api, admin].filter(Boolean)) {
    await writeFile(join(stack.scratch, `${server.label}.log`), server.output())
  }
  await stack.cleanup()
  await writeFile(join(stack.scratch, 'result.json'), JSON.stringify(evidence, null, 2))
  console.log(`request-budget evidence: ${stack.scratch}`)
}

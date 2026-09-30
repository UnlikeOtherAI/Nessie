import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import type { Browser } from 'playwright-core'
import { requestHash } from '@remember-ninja/learning'
import { EVALUATION_BUDGET, FIXTURE_BROWSER_CONTRACT, FIXTURE_CHECKER,
  FixtureActionSchema, type FixtureAction, type FixtureDriver, type FixtureRequest } from './contract.js'

const usedDrivers = new WeakSet<FixtureDriver>()
const cases = {
  'held-out-cs': { target: 'Náhradní součást 84', recovery: false },
  'held-out-ja': { target: '青い部品 27', recovery: false },
  'held-out-recovery': { target: 'Pièce de rechange 63', recovery: true },
} as const

/** A resettable read-only site. Only this service owns the expected answer and grader page handle. */
export const observeFixtureTrial = async (browser: Browser, request: FixtureRequest,
  instructions: string, driverFactory: () => FixtureDriver,
) => {
  const driver = driverFactory()
  if (usedDrivers.has(driver)) throw new Error('evaluation_driver_context_reused')
  usedDrivers.add(driver)
  const selected = cases[request.caseId]
  const records = [{ id: randomUUID(), label: 'Other item 11' }, { id: randomUUID(), label: selected.target },
    { id: randomUUID(), label: 'Other item 93' }]
  const target = records[1]!
  let lastRecordServed: string | null = null
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    if (req.method !== 'GET') { res.writeHead(405); res.end(); return }
    const path = new URL(req.url ?? '/', 'http://fixture.invalid').pathname
    const record = records.find(row => path === `/record/${row.id}`)
    if (record) {
      lastRecordServed = record.id
      res.end(`<!doctype html><html><body><h1>Record details</h1><main data-record="${record.id}">${record.label}</main></body></html>`)
      return
    }
    if (path !== '/') { res.writeHead(404); res.end(); return }
    res.end(`<!doctype html><html><body><h1>Catalogue</h1><label>Search<input id="search"
      value="${selected.recovery ? 'obsolete-filter' : ''}"></label><div id="records"></div><script>
      const rows=${JSON.stringify(records)};const field=document.getElementById('search');
      function render(){const shown=rows.filter(r=>r.label.includes(field.value));
      document.getElementById('records').replaceChildren(...shown.map(r=>{const link=document.createElement('a');
      link.href='/record/'+r.id;link.textContent=r.label;return link}));}
      field.addEventListener('input',render);render();</script></body></html>`)
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('fixture_address_unavailable')
  const origin = `http://127.0.0.1:${address.port}`
  let context: Awaited<ReturnType<Browser['newContext']>> | undefined
  const conversationId = randomUUID()
  const browserSessionId = randomUUID()
  const history: Array<{ action: FixtureAction; observation: string }> = []
  let interventions = 0
  let infrastructureUnknown = false
  const startedAt = Date.now()
  try {
    context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    await context.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort())
    const page = await context.newPage()
    page.setDefaultTimeout(3000)
    await page.goto(origin)
    for (let index = 0; index < EVALUATION_BUDGET.maxActions; index += 1) {
      if (Date.now() - startedAt > EVALUATION_BUDGET.timeoutMs) { infrastructureUnknown = true; break }
      const snapshot = (await page.locator('body').innerText()).slice(0, 6000)
      let action: FixtureAction
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const remaining = Math.max(1, EVALUATION_BUDGET.timeoutMs - (Date.now() - startedAt))
        action = FixtureActionSchema.parse(await Promise.race([
          driver.next({ conversationId, instructions,
            goal: `Open the details of the record named “${selected.target}”.`, snapshot, history: [...history] }),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('driver_timeout')),
            remaining) }),
        ]))
      } catch { infrastructureUnknown = true; break } finally { clearTimeout(timer) }
      if (action.kind === 'request_human_help') { interventions += 1; break }
      if (action.kind === 'done') break
      try {
        if (action.kind === 'fill') await page.getByLabel(action.label, { exact: true }).fill(action.value)
        else await page.getByRole('link', { name: action.label, exact: true }).click()
        history.push({ action, observation: 'action completed' })
      } catch {
        // A bad action is a candidate failure, not infrastructure evidence.
        history.push({ action, observation: 'action did not reach the requested control' })
      }
    }
    // Independent observation: neither driver return text nor a tool preview is the grader.
    const current = new URL(page.url())
    const recordId = await page.locator('main').getAttribute('data-record').catch(() => null)
    const text = await page.locator('body').innerText()
    const outcome = infrastructureUnknown || interventions > 0 ? 'unknown' as const
      : current.origin === origin && current.pathname === `/record/${target.id}`
        && lastRecordServed === target.id && recordId === target.id && text.includes(target.label)
          ? 'pass' as const : 'fail' as const
    return { conversationId, browserSessionId, outcome, interventions,
      observation: { checkerVersion: FIXTURE_CHECKER, caseId: request.caseId, arm: request.arm,
        executorKind: driver.kind, outcome, interventions,
        finalStateHash: requestHash({ path: current.pathname, recordId, text }),
        correctRecordObserved: outcome === 'pass', actions: history.length, elapsedMs: Date.now() - startedAt,
        budget: EVALUATION_BUDGET, environmentFingerprint: requestHash({
          contract: FIXTURE_BROWSER_CONTRACT, checker: FIXTURE_CHECKER, browserVersion: browser.version(),
            caseId: request.caseId }),
      } }
  } finally {
    await context?.close()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
}

import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { installTransport } from '../platform-skills/transport.mjs'

const directory = process.env.AGENT_TABS_EVIDENCE_DIR
assert.ok(directory, 'AGENT_TABS_EVIDENCE_DIR must point outside the checkout')
const output = resolve(directory), phase = process.env.AGENT_TABS_PHASE ?? 'after'
let server, browser
const results = []
try {
  server = await startAdmin()
  browser = await launchBrowser()
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce', locale: 'en-GB' })
    const { state } = await installTransport(context)
    await context.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
    state.agent.todosEnabled = true
    const agentId = state.agent.id, calls = [], allCalls = [], pageCalls = [], errors = []
    const meta = { total: 0, hasMore: false, nextCursor: null, prevCursor: null }
    const graph = { rootAgentId: agentId, revision: agentId, nodes: [{ agentId, name: state.agent.name,
      role: state.agent.role, model: null, provider: null, status: 'idle', canEdit: true }],
    edges: [], canEdit: true, truncated: false, jobs: [], assignments: [] }
    await context.route('**/api/agents/**', async route => {
      const path = new URL(route.request().url()).pathname
      const send = (data, pageMeta) => route.fulfill({ json: { data, ...(pageMeta ? { meta: pageMeta } : {}) } })
      if (path === `/api/agents/${agentId}/page/triggers`) return send({ triggers: [], activity: [], sources: [],
        done: { data: [], meta } })
      if (path === `/api/agents/${agentId}/page/sub-agents` || path === `/api/agents/${agentId}/specialists`) return send(graph)
      if (path === `/api/agents/${agentId}/todo-items` || path === `/api/agents/${agentId}/triggers/done`) return send([], meta)
      if ([`/api/agents/${agentId}/triggers`, `/api/agents/${agentId}/triggers/activity`,
        `/api/agents/${agentId}/trigger-sources`].includes(path)) return send([])
      return route.fallback()
    })
    let gap = false, gapDelivered = false
    await context.route('**/api/events/stream*', route => {
      const body = gap ? 'event: realtime.gap\ndata: {}\n\n' : ''
      if (gap) { gap = false; gapDelivered = true }
      return route.fulfill({ body, contentType: 'text/event-stream' })
    })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    const isTabRead = request => {
      const path = new URL(request.url()).pathname
      return request.method() === 'GET' && path.startsWith(`/api/agents/${agentId}/`)
        && path !== `/api/agents/${agentId}/page` && path !== `/api/agents/${agentId}/page/live`
        && /\/(page|skills|triggers|specialists|trigger-sources|todo-items)(\/|$)/.test(path)
    }
    page.on('request', request => {
      const path = new URL(request.url()).pathname
      if (path.startsWith('/api/')) allCalls.push(path)
      if (request.method() === 'GET' && path.startsWith(`/api/agents/${agentId}/`)
        && !path.endsWith('/page/live')) pageCalls.push(path)
      if (isTabRead(request)) calls.push(path)
    })
    const choose = async name => {
      const tab = page.getByRole('tab', { name, exact: true }).filter({ visible: true })
      if (await tab.count()) await tab.click()
      else {
        await page.getByRole('button', { name: 'Agent sections', exact: true }).filter({ visible: true }).click()
        await page.getByRole('option', { name, exact: true }).click()
      }
      await waitForStackSettled(page)
    }
    await page.goto(`${ADMIN_URL}/admin/agents/${agentId}`, { waitUntil: 'domcontentloaded', timeout: 180000 })
    await page.getByTestId('agent-tab-about').waitFor()
    await waitForStackSettled(page)
    assert.equal(pageCalls.filter(path => path === `/api/agents/${agentId}/page`).length, 1,
      'the parent page bootstraps once')
    calls.length = 0
    await choose('Skills')
    await page.getByRole('switch', { name: 'Research assistant can use this: Browser automation', exact: true }).first().waitFor()
    await waitForStackSettled(page)
    const screenshot = name => page.screenshot({ path: resolve(output, `${phase}-${name}-${width}.png`), fullPage: true })
    const row = { width, skills: calls.length }
    await screenshot('skills')
    for (const [tab, name] of [['Triggers', 'triggers'], ['Sub-agents', 'sub-agents'], ['To-dos', 'todos']]) {
      calls.length = 0
      // A tab's code loads on first open, behind a Suspense skeleton, and its read starts once it mounts:
      // count after that read, and long enough after it for a repeated read to show.
      const read = page.waitForRequest(isTabRead, { timeout: 30_000 }).catch(() => null)
      await choose(tab)
      await read
      await page.waitForTimeout(500)
      row[name] = calls.length
      await screenshot(name)
    }
    for (const tab of ['Skills', 'Triggers', 'Sub-agents', 'To-dos']) {
      calls.length = 0
      await choose(tab)
      row[`return-${tab}`] = calls.length
    }
    pageCalls.length = 0
    await choose('About')
    row['return-About'] = pageCalls.length
    assert.equal(row['return-About'], 0, `${width}: returning to About uses parent-seeded keys`)
    assert.deepEqual(errors, [])
    assert.equal(allCalls.some(path => path.startsWith('/api/outcome-jobs')
      || path.endsWith('/candidates') || /\/skills\/catalogue\/[^/]+$/.test(path)), false,
    'unopened documents, candidates and run details stay unread')
    results.push(row)
    // A dropped stream refreshes canonical keys without requesting the composite again.
    await choose('Skills')
    calls.length = 0
    state.policy.selections = [{ skillId: state.skills[0].id, loadMode: 'excluded' }]
    state.policy.revision++
    gap = true
    const switchedOff = page.getByRole('switch', { name: 'Research assistant can use this: Browser automation', exact: true })
      .filter({ visible: true }).first().and(page.locator('[aria-checked="false"]'))
    await switchedOff.waitFor({ timeout: 60000 })
    assert.ok(gapDelivered, 'the recovery frame reached the page')
    assert.equal(calls.some(path => path.includes('/page/')), false, 'recovery uses the existing facade reads')
    await choose('Triggers')
    assert.equal(calls.some(path => path.includes('/page/')), false, 'Triggers also refreshes its canonical keys')
    assert.deepEqual(errors, [])
    await context.close()
    const external = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const fixture = await installTransport(external)
    fixture.state.agent.executionMode = 'external_mcp'
    await external.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
    const externalPage = await external.newPage()
    externalPage.on('pageerror', error => errors.push(error.message))
    await externalPage.goto(`${ADMIN_URL}/admin/agents/${fixture.state.agent.id}?tab=skills`,
      { waitUntil: 'domcontentloaded', timeout: 180000 })
    const copy = JSON.parse(await readFile(new URL('../../src/i18n/locales/en-GB/platformSkills.json', import.meta.url), 'utf8'))
    await externalPage.getByText(copy.unsupportedSkills, { exact: true }).filter({ visible: true }).first().waitFor()
    await waitForStackSettled(externalPage)
    assert.deepEqual(errors, [])
    results.push({ width, scenario: 'unsupported', skills: fixture.state.calls.filter(call => call.method === 'GET').length })
    await external.close()
  }
  await writeFile(resolve(output, `${phase}-requests.json`), JSON.stringify(results, null, 2))
  console.table(results)
  for (const row of results) {
    if (row.scenario === 'unsupported') { assert.equal(row.skills, 1, `${row.width}: unsupported reads only policy`); continue }
    for (const tab of ['skills', 'triggers', 'sub-agents', 'todos']) assert.equal(row[tab], 1, `${row.width} ${tab}: first visit`)
    for (const tab of ['Skills', 'Triggers', 'Sub-agents', 'To-dos']) assert.equal(row[`return-${tab}`], 0, `${row.width} ${tab}: return`)
  }
} finally { await browser?.close(); if (server) await stopProcess(server) }

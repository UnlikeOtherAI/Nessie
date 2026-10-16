import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT, VIEWPORTS, adminMode } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { hostSnapshot, installLongTaskObserver, measureScenario, profiles } from './harness/browser-measurement.mjs'
import { validateScenario, fixtureContract } from './harness/fixture-contract.mjs'
import { compareResults, summarizeRuns } from './harness/statistics.mjs'
import { safeRequestUrl } from './harness/request-ledger.mjs'

const { values } = parseArgs({ options: {
  ticket: { type: 'string', default: 'PERF-00' }, mode: { type: 'string', default: 'capture' },
  evidence: { type: 'string' }, baseline: { type: 'string' }, candidate: { type: 'string' },
  samples: { type: 'string', default: '30' }, warmups: { type: 'string', default: '5' },
  timeout: { type: 'string', default: '60000' },
  profile: { type: 'string', default: 'standard' }, viewport: { type: 'string', default: 'all' },
  scenario: { type: 'string' }, 'base-url': { type: 'string' },
  'baseline-url': { type: 'string' }, 'baseline-revision': { type: 'string' },
  'product-revision': { type: 'string' }, reuse: { type: 'boolean', default: false },
  'no-server': { type: 'boolean', default: false },
} })

const numeric = (key, minimum) => {
  const number = Number(values[key])
  assert.ok(Number.isInteger(number) && number >= minimum, `--${key} must be an integer >= ${minimum}`)
  return number
}
const samples = numeric('samples', 1)
const warmups = numeric('warmups', 0)
const timeout = numeric('timeout', 1)
assert.ok(['capture', 'compare'].includes(values.mode), 'mode must be capture or compare')
if (values.mode === 'compare') {
  assert.ok(values.baseline || values['baseline-url'], 'Compare needs --baseline or --baseline-url')
}
if (values['baseline-url']) assert.ok(values['baseline-revision'], 'Alternating runs need --baseline-revision')
assert.ok(values.evidence && isAbsolute(values.evidence), '--evidence must be an absolute durable directory')
const evidence = resolve(values.evidence)
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'Evidence must live outside this worktree')
assert.ok(!evidence.replaceAll('\\', '/').includes('/.worktrees/'), 'Evidence cannot live in another worktree')
assert.ok(profiles[values.profile], 'unknown profile')
assert.ok(values.viewport === 'all' || VIEWPORTS[values.viewport], 'unknown viewport')
assert.notEqual(process.env.NAV_E2E_HEADED, '1', 'performance evaluations run headless')
await mkdir(evidence, { recursive: true })

const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }).trim()
const revision = values['product-revision'] ?? values.candidate ?? git('rev-parse', 'HEAD')
const report = { schemaVersion: 1, createdAt: new Date().toISOString(),
  evaluatorRevision: git('rev-parse', 'HEAD'), evaluatorTree: git('rev-parse', 'HEAD^{tree}'),
  evaluatorDirty: Boolean(git('status', '--porcelain')), productRevision: revision,
  productTree: git('rev-parse', `${revision}^{tree}`), buildMode: adminMode(), host: hostSnapshot(),
  protocol: { samples, warmups, alternating: Boolean(values['baseline-url']),
    profile: values.profile, settings: profiles[values.profile] }, fixtureContract,
  runs: [], summary: {}, limitations: [],
}
if (samples < 30 || warmups < 5) report.limitations.push('Smoke run only: below the common latency sample protocol.')
if (adminMode() !== 'preview') report.limitations.push('Dev mode: bytes and latency do not describe a production bundle.')
if (!values['baseline-url']) report.limitations.push('Single-tree capture; latency adoption requires a paired alternating comparison.')

const root = new URL('./scenarios/', import.meta.url)
const scenarios = []
for (const directory of await readdir(root, { withFileTypes: true })) {
  if (!directory.isDirectory() || !/^perf-\d{2}$/.test(directory.name)) continue
  if (values.ticket !== 'all' && directory.name !== values.ticket.toLowerCase()) continue
  for (const file of await readdir(new URL(`${directory.name}/`, root))) {
    if (!file.endsWith('.mjs')) continue
    const module = await import(new URL(`${directory.name}/${file}`, root))
    for (const scenario of module.scenarios ?? []) {
      validateScenario(scenario)
      if ((values.ticket === 'all' || scenario.ticket === values.ticket)
        && (!values.scenario || scenario.id === values.scenario)) scenarios.push(scenario)
    }
  }
}
assert.ok(scenarios.length, 'No scenarios matched; check --ticket and --scenario')
assert.equal(new Set(scenarios.map(({ id }) => id)).size, scenarios.length, 'Scenario IDs must be unique')

let server
let browser
const save = async () => {
  report.summary = summarizeRuns(report.runs.filter((run) => run.target === 'candidate'))
  if (values['baseline-url']) {
    report.baselineSummary = summarizeRuns(report.runs.filter((run) => run.target === 'baseline'))
    report.comparison = compareResults({ summary: report.baselineSummary }, report)
  }
  await writeFile(resolve(evidence, 'result.json'), `${JSON.stringify(report, null, 2)}\n`)
}
try {
  if (!values['no-server']) server = await startAdmin({ reuseExisting: values.reuse })
  const baseURL = values['base-url'] ?? ADMIN_URL
  const html = await fetch(baseURL).then((response) => response.text())
  assert.equal(html.includes('@vite/client'), adminMode() === 'dev', 'Server build mode must match requested mode')
  if (values['baseline-url']) {
    const baselineHtml = await fetch(values['baseline-url']).then((response) => response.text())
    assert.equal(baselineHtml.includes('@vite/client'), adminMode() === 'dev', 'Baseline build mode must match')
  }
  browser = await launchBrowser()
  report.browser = browser.version()
  const viewports = values.viewport === 'all' ? ['desktop', 'phone'] : [values.viewport]
  for (const scenario of scenarios) for (const viewport of viewports) {
    const scenarioSamples = scenario.samples ?? samples
    const scenarioWarmups = scenario.warmups ?? warmups
    for (let index = -scenarioWarmups; index < scenarioSamples; index += 1) {
      const targets = values['baseline-url']
        ? [{ label: 'baseline', url: values['baseline-url'] }, { label: 'candidate', url: baseURL }]
        : [{ label: 'candidate', url: baseURL }]
      if (index % 2) targets.reverse()
      for (const target of targets) {
        const context = await browser.newContext({ viewport: {
          width: VIEWPORTS[viewport].width, height: VIEWPORTS[viewport].height,
        }, hasTouch: VIEWPORTS[viewport].hasTouch, deviceScaleFactor: 2, locale: 'en-GB' })
        await installLongTaskObserver(context)
        const page = await context.newPage()
        const pageErrors = []
        const consoleErrors = []
        page.on('pageerror', (error) => pageErrors.push(error.name))
        page.on('console', (message) => {
          if (message.type() !== 'error') return
          consoleErrors.push({ type: message.type(),
            fingerprint: createHash('sha256').update(message.text()).digest('hex'),
            url: message.location().url ? safeRequestUrl(message.location().url) : null,
            ...(scenario.fixtureMode === 'mock-http' ? { text: message.text() } : {}) })
        })
        page.setDefaultTimeout(timeout)
        page.setDefaultNavigationTimeout(120_000)
        const run = { scenario: scenario.id, ticket: scenario.ticket, fixtureMode: scenario.fixtureMode,
          description: scenario.description, viewport, profile: values.profile, target: target.label,
          viewportSettings: { ...VIEWPORTS[viewport], deviceScaleFactor: 2, locale: 'en-GB' },
          productRevision: target.label === 'baseline' ? values['baseline-revision'] : revision,
          sample: index, warmup: index < 0, status: 'running', host: hostSnapshot() }
        try {
          const fixture = await scenario.prepare({ page, context, baseURL: target.url,
            profile: values.profile, viewport, productRevision: run.productRevision })
          if (fixture?.evidence) run.fixture = fixture.evidence
          Object.assign(run, await measureScenario({ page, context, scenario, fixture,
            baseURL: target.url, profile: values.profile, viewport }), { status: 'passed' })
          assert.deepEqual(pageErrors, [], 'Scenario must have no browser page errors')
          assert.deepEqual(consoleErrors.map(({ fingerprint, url }) => ({ fingerprint, url })),
            (scenario.expectedConsoleErrors ?? []).map(({ text, url }) => ({ url,
              fingerprint: createHash('sha256').update(text).digest('hex') })),
            'Scenario must have no unexpected browser console errors')
          assert.equal(await page.getByRole('heading', { name: /^(Something went wrong|Nessie has been updated)$/ })
            .count(), 0, 'Scenario must not finish on the router error boundary')
          if (index === 0) await page.screenshot({ path: resolve(evidence,
            `${scenario.id}-${viewport}-${target.label}.png`), animations: 'disabled', fullPage: true })
        } catch (error) {
          if (error.measurement) Object.assign(run, error.measurement)
          run.status = 'failed'
          run.errorType = error.name
          await page.screenshot({ path: resolve(evidence, `${scenario.id}-${viewport}-failure.png`) }).catch(() => {})
          console.error(`${scenario.id}/${viewport}/${index}: ${error.name}`)
          if (scenario.fixtureMode === 'mock-http') console.error(error.message)
          process.exitCode = 1
        } finally {
          report.runs.push(run)
          run.pageErrorTypes = pageErrors
          run.consoleErrors = consoleErrors
          await context.close()
          await save()
        }
        console.log(`${scenario.id}/${viewport}/${target.label}/${index}: ${run.status}`)
      }
    }
  }
  if (values.baseline) {
    const baseline = JSON.parse(await readFile(values.baseline, 'utf8'))
    report.comparison = compareResults(baseline, report)
    if (values.mode === 'compare') {
      assert.equal(baseline.buildMode, report.buildMode, 'Compare the same build mode')
      assert.equal(baseline.host.hostname, report.host.hostname, 'Compare the same host')
      assert.equal(baseline.browser, report.browser, 'Compare the same browser version')
      assert.equal(baseline.protocol.profile, report.protocol.profile, 'Compare the same throttle profile')
    }
  }
} finally {
  await save()
  await browser?.close()
  await stopProcess(server)
}
console.log(`interface-performance: evidence ${evidence}`)

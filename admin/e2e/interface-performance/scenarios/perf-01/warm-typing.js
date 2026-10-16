// Ticket-owned warm interaction profile. This does not measure cold startup.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { launchBrowser } from '../../../navigation/lib/browser.mjs'
import { VIEWPORTS, REPO_ROOT } from '../../../navigation/lib/config.mjs'
import { hostSnapshot, installLongTaskObserver, measureScenario } from '../../harness/browser-measurement.mjs'
import { distribution, summarizeRuns } from '../../harness/statistics.mjs'
import { prepareTypingFixture } from './typing.mjs'
import { scrollTranscriptEdge, settleTranscript, transcriptSnapshot } from './transcript-probe.js'
import { verifyProductionBuild } from './production-build-proof.js'

const { values } = parseArgs({ options: { evidence: { type: 'string' },
  'baseline-url': { type: 'string', default: 'http://127.0.0.1:5965' },
  'candidate-url': { type: 'string', default: 'http://127.0.0.1:5975' },
  'baseline-revision': { type: 'string', default: '95fa0a3860ed4042a13acb3bb8db8541eb920fee' },
  'candidate-revision': { type: 'string' }, viewport: { type: 'string', default: 'desktop' },
  'baseline-manifest': { type: 'string' }, 'candidate-manifest': { type: 'string' },
  samples: { type: 'string', default: '30' }, warmups: { type: 'string', default: '5' },
  pages: { type: 'string', default: '1,5,20' },
} })
assert.ok(values.evidence && isAbsolute(values.evidence) && !values.evidence.replaceAll('\\', '/').includes('/.worktrees/'))
assert.ok(values['candidate-revision'], 'Name the exact built candidate revision')
assert.ok(VIEWPORTS[values.viewport])
const samples = Number(values.samples)
const warmups = Number(values.warmups)
assert.ok(Number.isInteger(samples) && samples > 0 && Number.isInteger(warmups) && warmups >= 0)
const scales = values.pages.split(',').map(Number)
assert.ok(scales.length && scales.every((scale) => [1, 5, 20].includes(scale)))
const proveBuild = label => verifyProductionBuild({ baseURL: values[`${label}-url`],
  manifestPath: values[`${label}-manifest`], revision: values[`${label}-revision`] })
const buildProof = {}
for (const label of ['baseline', 'candidate']) buildProof[label] = await proveBuild(label)
await mkdir(values.evidence, { recursive: true })
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }).trim()
const report = { evaluatorRevision: git('rev-parse', 'HEAD'), evaluatorTree: git('rev-parse', 'HEAD^{tree}'),
  evaluatorDirty: Boolean(git('status', '--porcelain')), host: hostSnapshot(), runs: [], preparation: [], buildProof,
  protocol: { samples, warmups, pages: scales, viewport: values.viewport, alternating: true,
    cache: 'One baseline and one candidate context per scale; history loaded once, reused warm contexts.',
    focus: 'Each target is brought to foreground before capture; normal focus reconciliation stays enabled. Work crossing the capture boundary is counted.',
    editsPerCycle: 4, measuredEditsPerContext: samples * 4,
    method: 'Four actual composer input events returning the draft to empty, then a fixed up/down scroll. CDP CPU boundaries exclude history preparation.' },
  limitations: [
    'WebSocket observation starts after preparation. Frames on already-open sockets are not retrospectively observed; traffic totals do not prove zero realtime frames.',
    'Current-main windowing and async JOSE are upstream changes. Frozen-to-final totals do not attribute their effects to PERF-01.',
    'Whole-cycle CPU includes intentional scrolling and window mounts. Typing-only formatting counters are recorded before scrolling.',
    ...(samples < 30 || warmups < 5 ? ['Calibration only: below the warm interaction sample protocol.'] : []),
  ],
}
const save = async () => {
  report.summary = summarizeRuns(report.runs.filter((run) => run.target === 'candidate'))
  report.baselineSummary = summarizeRuns(report.runs.filter((run) => run.target === 'baseline'))
  report.interactions = Object.fromEntries(['baseline', 'candidate'].map((target) => [target,
    Object.fromEntries(scales.map((pages) => {
      const rows = report.runs.filter((run) => run.target === target && !run.warmup && run.status === 'passed'
        && run.scenario === `perf-01-warm-typing-${pages}-pages`)
      return [pages, { cycles: rows.length, inputFrameMs: distribution(rows.flatMap((run) => run.inputLatenciesMs)),
        scriptDurationMs: distribution(rows.map((run) => run.cpu.scriptDurationMs)),
        taskDurationMs: distribution(rows.map((run) => run.cpu.taskDurationMs)),
        dateHeadingFormats: distribution(rows.map((run) => run.dateHeadingFormats)),
        rowClockFormats: distribution(rows.map((run) => run.rowClockFormats)),
        typingRowClockFormats: distribution(rows.map((run) => run.typingClockFormats)) }]
    }))]))
  await writeFile(resolve(values.evidence, 'warm-typing.json'), `${JSON.stringify(report, null, 2)}\n`)
}
const browser = await launchBrowser()
report.browser = browser.version()
try {
  for (const historyPages of scales) {
    const targets = []
    try {
      for (const label of ['baseline', 'candidate']) {
        const viewport = VIEWPORTS[values.viewport]
        const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height },
          hasTouch: viewport.hasTouch, deviceScaleFactor: 2, locale: 'en-GB' })
        const target = { context, label, baseURL: values[`${label}-url`], errors: [], events: [] }
        targets.push(target)
        await installLongTaskObserver(context)
        const page = await context.newPage()
        page.setDefaultTimeout(30_000)
        page.setDefaultNavigationTimeout(120_000)
        const errors = target.errors
        page.on('pageerror', (error) => errors.push(error.name))
        page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
        for (const event of ['crash', 'close']) page.on(event, () => target.events.push({ event, at: Date.now() }))
        page.on('framenavigated', (frame) => {
          if (frame === page.mainFrame()) target.events.push({ event: 'navigation', at: Date.now(),
            path: frame.url().startsWith('http') ? new URL(frame.url()).pathname : frame.url() })
        })
        const baseURL = values[`${label}-url`]
        const started = performance.now()
        const preparation = { target: label, historyPages, status: 'pending', events: target.events, browserErrors: errors }
        report.preparation.push(preparation)
        try {
          const fixture = await prepareTypingFixture({ page, context, baseURL }, historyPages)
          Object.assign(preparation, { status: 'passed', durationMs: performance.now() - started,
            loadedPages: fixture.loadedPages.size, historyCoverage: fixture.historyCoverage,
            preparedTranscript: fixture.preparedTranscript })
          Object.assign(target, { page, fixture })
        } catch (error) {
          Object.assign(preparation, { status: 'failed', durationMs: performance.now() - started, errorType: error.name })
          preparation.document = await page.evaluate(() => ({ path: location.pathname,
            timeOrigin: performance.timeOrigin, navigation: performance.getEntriesByType('navigation')[0]?.type,
            readyState: document.readyState, rows: document.querySelectorAll('[data-message-id]').length,
            content: document.body?.innerText.slice(0, 1_000) })).catch(() => null)
          await page.screenshot({ path: resolve(values.evidence, `${label}-${historyPages}-pages-preparation-failure.png`) })
            .catch(() => undefined)
          throw error
        }
      }
      for (let index = -warmups; index < samples; index += 1) {
        const order = index % 2 ? [...targets].reverse() : targets
        for (const target of order) {
          const { page, context, fixture, label, baseURL, errors } = target
          const host = hostSnapshot()
          const latencies = []
          let typingCounts
          const scenario = { settleMs: 0, run: async () => {
            for (let edit = 0; edit < 4; edit += 1) {
              const started = performance.now()
              if (edit % 2) await page.keyboard.press('Backspace')
              else await page.keyboard.insertText('a')
              await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)))
              latencies.push(performance.now() - started)
            }
            assert.equal((await fixture.composer.innerText()).trim(), '')
            typingCounts = await page.evaluate(() => ({ headings: window.__perfDateHeadingFormats,
              clocks: window.__perfClockFormats }))
            const scroller = page.getByTestId('channel-content-scroll')
            await scroller.evaluate((element) => {
              element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight - 240)
            })
            await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)))
            await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight })
            // Include the scroll's real measurement/settling work in cycle CPU.
            // Avoid an all-row DOM scan inside the CPU boundary on the legacy baseline.
            await scroller.evaluate(async element => {
              let previous = ''; let stable = 0
              for (let frame = 0; frame < 240; frame++) {
                await new Promise(requestAnimationFrame)
                const state = `${element.scrollTop}:${element.scrollHeight}:${element.clientHeight}`
                stable = state === previous ? stable + 1 : 0
                if (stable >= 8) {
                  if (Math.abs(element.scrollHeight - element.scrollTop - element.clientHeight) > 2) {
                    throw new Error('The warm scroll did not return to the latest message')
                  }
                  return
                }
                previous = state
              }
              throw new Error('The warm scroll did not settle')
            })
          } }
          let result
          try {
            await page.bringToFront()
            await page.waitForFunction(() => document.visibilityState === 'visible')
            await scrollTranscriptEdge(page, 'end')
            await fixture.composer.click()
            await settleTranscript(page)
            await page.evaluate(() => {
              window.__perfDateHeadingFormats = 0; window.__perfClockFormats = 0
              window.__interfacePerformanceLongTasks = []
            })
            result = await measureScenario({ page, context, fixture, scenario, baseURL,
              profile: 'standard', viewport: values.viewport })
            assert.deepEqual(errors, [], 'Warm interactions must not hide browser or caught render errors')
            report.runs.push({ ...result, scenario: `perf-01-warm-typing-${historyPages}-pages`,
              viewport: values.viewport, profile: 'standard', target: label, sample: index, warmup: index < 0, status: 'passed',
              host, productRevision: values[`${label}-revision`], inputLatenciesMs: latencies,
              typingDateHeadingFormats: typingCounts.headings, typingClockFormats: typingCounts.clocks,
              completedTranscript: await transcriptSnapshot(page),
              dateHeadingFormats: await page.evaluate(() => window.__perfDateHeadingFormats),
              rowClockFormats: await page.evaluate(() => window.__perfClockFormats) })
          } catch (error) {
            report.runs.push({ ...(error.measurement ?? result), scenario: `perf-01-warm-typing-${historyPages}-pages`,
              viewport: values.viewport, profile: 'standard', target: label, sample: index, warmup: index < 0,
              status: 'failed', host, errorType: error.name, productRevision: values[`${label}-revision`],
              inputLatenciesMs: latencies, browserErrors: errors })
            await save()
            throw error
          }
          await save()
        }
      }
      for (const { page, label } of targets) await page.screenshot({ path: resolve(values.evidence,
        `${label}-${historyPages}-pages-${values.viewport}.png`) })
      console.log(`warm typing ${historyPages} pages: ${samples} measured alternating cycles passed`)
    } finally { for (const { context } of targets) await context.close() }
  }
} catch (error) {
  report.failure = { errorType: error.name, message: error.message }
  throw error
} finally {
  await browser.close()
  report.finalBuildProof = {}
  for (const label of ['baseline', 'candidate']) {
    try {
      report.finalBuildProof[label] = await proveBuild(label)
      assert.deepEqual(report.finalBuildProof[label], buildProof[label], 'The served production build stays unchanged through profiling')
    } catch (error) {
      report.finalBuildProof[label] = { status: 'failed', errorType: error.name, message: error.message }
    }
  }
  report.status = report.preparation.length === scales.length * 2
    && report.preparation.every(preparation => preparation.status === 'passed')
    && report.runs.length === scales.length * 2 * (samples + warmups)
    && report.runs.every(run => run.status === 'passed')
    && Object.values(report.finalBuildProof).every(proof => proof.status !== 'failed') ? 'passed' : 'failed'
  await save()
  if (!report.failure) assert.equal(report.status, 'passed', 'The complete warm profile and unchanged production provenance are required')
}

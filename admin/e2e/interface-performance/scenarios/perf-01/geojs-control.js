// Bounded production correctness/country-wait control, separate from cold latency acceptance.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { launchBrowser } from '../../../navigation/lib/browser.mjs'
import { REPO_ROOT, VIEWPORTS } from '../../../navigation/lib/config.mjs'
import { hostSnapshot } from '../../harness/browser-measurement.mjs'
import { anonymous, go, picker } from './startup.mjs'
import { verifyProductionBuild } from './production-build-proof.js'

const { values } = parseArgs({ options: { evidence: { type: 'string' }, 'base-url': { type: 'string' },
  'product-revision': { type: 'string' }, 'build-manifest': { type: 'string' },
  viewport: { type: 'string', default: 'all' }, case: { type: 'string' },
} })
assert.ok(values.evidence && isAbsolute(values.evidence)
  && !values.evidence.replaceAll('\\', '/').includes('/.worktrees/'))
assert.match(values['product-revision'] ?? '', /^[a-f0-9]{40}$/)
assert.ok(values['base-url'] && (values.viewport === 'all' || VIEWPORTS[values.viewport]))
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }).trim()
const cases = [
  { id: 'stored', stored: 'de', locales: ['nl-NL'], expected: 'de', skip: true },
  { id: 'pending', stored: 'de', pending: 'it', locales: ['fr-FR'], expected: 'it', skip: true },
  { id: 'supported', stored: null, locales: ['nl-NL', 'fr-CA', 'en-US'], expected: 'fr', skip: true },
  { id: 'unsupported-abort', stored: null, locales: ['nl-NL'], expected: 'en-GB', response: 'held' },
  { id: 'unsupported-rejected', stored: null, locales: ['nl-NL'], expected: 'en-GB', response: 'rejected' },
  { id: 'unsupported-success', stored: null, locales: ['nl-NL'], expected: 'cs', response: 'success' },
].filter(control => !values.case || control.id === values.case)
assert.ok(cases.length)
const viewports = values.viewport === 'all' ? ['desktop', 'phone'] : [values.viewport]
const prove = () => verifyProductionBuild({ baseURL: values['base-url'], manifestPath: values['build-manifest'],
  revision: values['product-revision'] })
const report = { productRevision: values['product-revision'], evaluatorRevision: git('rev-parse', 'HEAD'),
  evaluatorDirty: Boolean(git('status', '--porcelain')), host: hostSnapshot(), buildProof: await prove(), runs: [],
  method: 'Actual production fetch/AbortSignal, first controlled picker/H1 DOM and first native locale message.',
  limitations: ['N=1 controlled correctness/country-wait observation per cell; no qualified startup latency claim.',
    'DOM commit observation is not a paint timestamp. Country responses are synthetic, not real GeoIP/UOA transport.',
    'Preserved artifacts are pre-final controls; repeat source-sensitive checks on the final candidate.'],
}
await mkdir(values.evidence, { recursive: true })
const browser = await launchBrowser()
report.browser = browser.version()
try {
  for (const viewport of viewports) for (const control of cases) {
    const size = VIEWPORTS[viewport]
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height },
      hasTouch: size.hasTouch, locale: 'en-GB', deviceScaleFactor: 2 })
    const fixture = await anonymous(context, {
      language: control.stored, interfaceLanguages: control.locales, native: true,
    })
    if (control.pending) await context.addCookies([{ name: 'nessie.pending_locale', value: control.pending,
      url: values['base-url'], sameSite: 'Lax' }])
    await context.addInitScript(() => {
      const trace = { country: [], choices: [] }
      window.__perfCountryControl = trace
      const original = window.fetch.bind(window)
      window.fetch = (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.url, location.href)
        if (url.href !== 'https://get.geojs.io/v1/ip/country.json') return original(input, init)
        const attempt = { startedMs: performance.now() }
        trace.country.push(attempt)
        init?.signal?.addEventListener('abort', () => { attempt.abortedMs = performance.now() }, { once: true })
        return original(input, init).then(response => {
          attempt.endedMs = performance.now(); attempt.status = response.status
          return response
        }, error => {
          attempt.endedMs = performance.now(); attempt.errorType = error.name
          throw error
        })
      }
      const observe = () => {
        const select = [...document.querySelectorAll('select')]
          .find(node => node.querySelector('option[value="en-GB"]'))
        if (!select) return
        const choice = { atMs: performance.now(), value: select.value,
          heading: document.querySelector('h1')?.textContent ?? null, htmlLanguage: document.documentElement.lang }
        const previous = trace.choices.at(-1)
        if (choice.value !== previous?.value || choice.heading !== previous?.heading) trace.choices.push(choice)
      }
      new MutationObserver(observe).observe(document, { childList: true, subtree: true, attributes: true,
        attributeFilter: ['lang', 'selected'] })
      document.addEventListener('change', observe, true)
    })
    let countryRequests = 0
    const held = []
    const errors = []
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', error => errors.push({ kind: 'pageerror', text: error.message }))
    page.on('console', message => {
      if (message.type() !== 'error') return
      const url = message.location().url
      errors.push({ kind: 'console', path: url ? new URL(url).pathname : null, text: message.text() })
    })
    await context.route('https://get.geojs.io/**', route => {
      countryRequests += 1
      if (control.response === 'rejected') return route.abort('failed')
      const respond = async () => {
        if (control.response === 'held') await new Promise(resolve => setTimeout(resolve, 2_000))
        await route.fulfill({ json: { country: 'CZ' } }).catch(() => undefined)
      }
      const work = respond()
      held.push(work)
      return work
    })
    const run = { id: control.id, viewport, expectedLanguage: control.expected, host: hostSnapshot() }
    try {
      await go(page, values['base-url'], '/login')
      await picker(page).waitFor()
      await page.waitForFunction(language => document.documentElement.lang === language, control.expected)
      const restoration = fixture.authRestorationResponse ?? await page.waitForResponse(response =>
        new URL(response.url()).pathname === '/api/auth/refresh' && response.status() === 401)
      assert.equal(await restoration.finished(), null)
      const catalogPath = `admin/src/i18n/locales/${control.expected}/auth.json`
      const copy = JSON.parse(git('show', `${values['product-revision']}:${catalogPath}`))
      await page.getByRole('heading', { name: copy.surface.title, exact: true }).waitFor()
      assert.equal(await picker(page).inputValue(), control.expected)
      const trace = await page.evaluate(() => ({ ...window.__perfCountryControl,
        native: window.__performanceLocaleMessages.filter(message => message.type === 'nessie:locale') }))
      assert.equal(countryRequests, control.skip ? 0 : 1)
      assert.equal(trace.country.length, control.skip ? 0 : 1)
      assert.ok(trace.choices.length > 0)
      assert.ok(trace.choices.every(choice =>
        choice.value === control.expected && choice.heading === copy.surface.title),
        'The first and subsequent controlled picker/title never show another language')
      assert.equal(trace.native[0]?.language, control.expected, 'The first native locale uses the initial choice')
      if (control.response === 'held') {
        assert.equal(trace.country[0].errorType, 'AbortError')
        assert.ok(trace.country[0].abortedMs - trace.country[0].startedMs >= 1_400)
        assert.ok(trace.choices[0].atMs >= trace.country[0].abortedMs,
          'No wrong-language shell precedes the country decision')
      }
      const expectedErrors = [...(control.response === 'rejected' ? [{ kind: 'console', path: '/v1/ip/country.json',
        text: 'Failed to load resource: net::ERR_FAILED' }] : []), ...['/api/auth/me', '/api/auth/refresh']
        .map(path => ({ kind: 'console', path,
          text: 'Failed to load resource: the server responded with a status of 401 (Unauthorized)' }))]
      assert.deepEqual(errors, expectedErrors, 'Only the exact deliberately failed resources may report errors')
      const pending = (await context.cookies()).find(cookie => cookie.name === 'nessie.pending_locale')?.value ?? null
      assert.equal(pending, control.pending ?? null, 'An automatic country suggestion stages no explicit preference')
      Object.assign(run, { status: 'passed', countryRequests, trace, errors })
      await page.screenshot({ path: resolve(values.evidence, `${control.id}-${viewport}.png`) })
    } catch (error) {
      Object.assign(run, { status: 'failed', countryRequests, errors, errorType: error.name, message: error.message,
        trace: await page.evaluate(() => window.__perfCountryControl).catch(() => null) })
      await page.screenshot({ path: resolve(values.evidence, `${control.id}-${viewport}-failure.png`) })
        .catch(() => undefined)
      throw error
    } finally {
      report.runs.push(run)
      await Promise.allSettled(held)
      await context.close()
      await writeFile(resolve(values.evidence, 'geojs-control.json'), `${JSON.stringify(report, null, 2)}\n`)
    }
  }
} catch (error) {
  report.failure = { errorType: error.name, message: error.message }
  throw error
} finally {
  await browser.close()
  try {
    report.finalBuildProof = await prove()
    assert.deepEqual(report.finalBuildProof, report.buildProof)
  } catch (error) { report.provenanceFailure = { errorType: error.name, message: error.message } }
  report.status = report.runs.length === cases.length * viewports.length
    && report.runs.every(run => run.status === 'passed')
    && !report.provenanceFailure ? 'passed' : 'failed'
  await writeFile(resolve(values.evidence, 'geojs-control.json'), `${JSON.stringify(report, null, 2)}\n`)
  if (!report.failure) assert.equal(report.status, 'passed')
}

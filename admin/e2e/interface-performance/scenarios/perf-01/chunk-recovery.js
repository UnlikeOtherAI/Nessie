// Production-only checks of the existing global missing-chunk recovery.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { launchBrowser } from '../../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../../navigation/lib/config.mjs'
import { anonymous, go, languages, picker } from './startup.mjs'
import { prepareTicketFixture } from './tickets.mjs'
import { dashboardRoom, scenarios as dashboardScenarios } from './dashboard-canvas.mjs'
import { verifyProductionBuild } from './production-build-proof.js'

const { values } = parseArgs({ options: { evidence: { type: 'string' }, 'base-url': { type: 'string' },
  'product-revision': { type: 'string' }, 'build-manifest': { type: 'string' } } })
assert.ok(values.evidence && isAbsolute(values.evidence), 'Use an absolute durable evidence directory')
assert.ok(!values.evidence.replaceAll('\\', '/').includes('/.worktrees/'), 'Evidence stays outside worktrees')
const baseURL = values['base-url'] ?? ADMIN_URL
assert.ok(values['product-revision'], 'Name the exact built product revision')
const html = await fetch(baseURL).then((response) => response.text())
assert.ok(!html.includes('@vite/client'), 'Use a production bundle')
const proveBuild = () => verifyProductionBuild({ baseURL, manifestPath: values['build-manifest'],
  revision: values['product-revision'] })
const buildProof = await proveBuild()
await mkdir(values.evidence, { recursive: true })
const browser = await launchBrowser()
const results = []
const report = { productRevision: values['product-revision'], evaluatorRevision: execFileSync('git', ['rev-parse', 'HEAD'],
  { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }).trim(), browser: browser.version(),
  method: 'Functional missing-chunk recovery on a production preview; no latency claim.',
  entryScripts: [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((match) => match[1]), buildProof, results }
const room = '/channels/11111111-1111-4111-8111-000000000008'
const card = (page) => page.getByRole('button', { name: 'Open Performance ticket 1', exact: true }).first()
const title = (page) => page.getByRole('textbox', { name: /^Title/ })
const description = (page) => page.getByRole('textbox', { name: 'Description', exact: true })
const ticketReady = async (page) => { await card(page).click(); await title(page).waitFor() }

try {
  // Discover the selected language asset from the production app, without
  // relying on a hash or a second mapping of catalog chunks to languages.
  const localePaths = new Map()
  for (const language of languages) {
    const discovery = await browser.newContext()
    try {
      await anonymous(discovery, { language })
      const discoveryPage = await discovery.newPage()
      const paths = new Set()
      discoveryPage.on('request', request => {
        const path = new URL(request.url()).pathname
        if (/\/assets\/catalog-[^/]+\.js$/.test(path)) paths.add(path)
      })
      await go(discoveryPage, baseURL, '/login')
      await picker(discoveryPage).waitFor()
      await discoveryPage.waitForFunction(language => document.documentElement.lang === language, language)
      assert.equal(await picker(discoveryPage).inputValue(), language)
      assert.equal(paths.size, language === 'en-GB' ? 0 : 1, 'Only the selected nondefault catalog is requested')
      if (language !== 'en-GB') localePaths.set(language, [...paths][0])
    } finally { await discovery.close() }
  }
  assert.equal(new Set(localePaths.values()).size, languages.length - 1, 'Each nondefault locale has its own exact asset')
  report.localePaths = Object.fromEntries(localePaths)

  const cases = [...localePaths].map(([language, path]) => ({ kind: 'locale', language, path }))
    .concat(['ticket', 'editor', 'dashboard'].map(kind => ({ kind })))
  for (const { kind, language, path } of cases) for (const persistent of [false, true]) {
    const id = `${kind}${language ? `-${language}` : ''}-${persistent ? 'persistent' : 'recovered'}`
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-GB' })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    if (kind === 'locale') await anonymous(context, { language })
    else if (kind === 'dashboard') await dashboardScenarios[0].prepare({ context, page })
    else await prepareTicketFixture({ context, page })
    const pattern = kind === 'locale' ? new RegExp(`${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
      : kind === 'ticket' ? /\/assets\/TaskDialog-[^/]+\.js$/
        : kind === 'dashboard' ? /\/assets\/DashboardCanvas-[^/]+\.js$/ : /\/assets\/MarkdownEditor-[^/]+\.js$/
    let requests = 0
    let documents = 0
    page.on('domcontentloaded', () => { documents += 1 })
    await context.route(pattern, (route) => {
      requests += 1
      return persistent || requests === 1
        ? route.fulfill({ status: 404, contentType: 'text/html', body: '<html><body>404</body></html>' })
        : route.continue()
    })
    try {
      await go(page, baseURL, kind === 'locale' ? '/login' : kind === 'dashboard' ? `/channels/${dashboardRoom.id}` : room)
      if (kind !== 'locale' && kind !== 'dashboard') {
        await card(page).waitFor()
        if (kind === 'editor') await ticketReady(page)
        else await card(page).click()
        if (kind === 'editor') await page.getByTestId('task-description-read').click()
      }
      await page.waitForFunction(() => sessionStorage.getItem('nessie.staleChunkReloadedAt') !== null)
      await page.waitForFunction(() => performance.getEntriesByType('navigation')[0]?.type === 'reload')
      await page.waitForLoadState('domcontentloaded')
      if (kind === 'locale') {
        await picker(page).waitFor()
        const expected = persistent ? 'en-GB' : language
        await page.waitForFunction((language) => document.documentElement.lang === language, expected)
        assert.equal(await picker(page).inputValue(), expected)
        assert.doesNotMatch(await page.locator('body').innerText(), /login\.(?:language|title)/)
      } else if (kind === 'dashboard') {
        if (persistent) await page.getByRole('heading', { name: 'Nessie has been updated', exact: true }).waitFor()
        else await page.getByTestId('dashboard-presentation-preview').getByText('Delivered tickets', { exact: true }).waitFor()
      } else {
        if (kind === 'editor') {
          await ticketReady(page)
          await page.getByTestId('task-description-read').click()
        } else {
          await card(page).click()
          if (!persistent) await title(page).waitFor()
        }
        if (persistent) {
          await page.getByRole('heading', { name: 'Nessie has been updated', exact: true }).waitFor()
          await page.getByRole('button', { name: 'Reload', exact: true }).waitFor()
        } else if (kind === 'editor') await description(page).waitFor()
      }
      assert.equal(documents, 2, `${id} reloads exactly once`)
      assert.ok(requests >= 2, `${id} retries the missing asset after the reload`)
      await page.screenshot({ path: resolve(values.evidence, `${id}.png`) })
      results.push({ id, status: 'passed', requests, documentLoads: documents })
      console.log(`${id}: passed`)
    } catch (error) {
      results.push({ id, status: 'failed', requests, documentLoads: documents, errorType: error.name })
      await page.screenshot({ path: resolve(values.evidence, `${id}-failure.png`) }).catch(() => undefined)
      throw error
    } finally { await context.close() }
  }
} catch (error) {
  report.failure = { errorType: error.name, message: error.message }
  throw error
} finally {
  await browser.close()
  try {
    report.finalBuildProof = await proveBuild()
    assert.deepEqual(report.finalBuildProof, buildProof, 'The served build stays unchanged through chunk recovery')
  } catch (error) {
    report.finalBuildProof = { status: 'failed', errorType: error.name, message: error.message }
  }
  report.status = results.length === 18 && results.every(result => result.status === 'passed')
    && report.finalBuildProof.status !== 'failed' ? 'passed' : 'failed'
  await writeFile(resolve(values.evidence, 'chunk-recovery.json'), `${JSON.stringify(report, null, 2)}\n`)
  if (!report.failure) assert.equal(report.status, 'passed', 'All eighteen recovery cases and unchanged production provenance are required')
}

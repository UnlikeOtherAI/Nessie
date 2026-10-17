import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { REPO_ROOT, VIEWPORTS } from '../navigation/lib/config.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { RequestLedger } from './harness/request-ledger.mjs'
import { hostSnapshot, profiles } from './harness/browser-measurement.mjs'
import { installGlobalGapFixture } from './scenarios/perf-07/global-gap-fixture.mjs'

const { values } = parseArgs({ options: { url: { type: 'string' }, evidence: { type: 'string' },
  'product-revision': { type: 'string' }, 'asset-sha256': { type: 'string' },
  profile: { type: 'string', default: 'standard' }, viewport: { type: 'string', default: 'all' } } })
assert.ok(values.url && values['product-revision'] && values['asset-sha256'])
assert.ok(values.evidence && isAbsolute(values.evidence))
const directory = resolve(values.evidence)
assert.ok(relative(REPO_ROOT, directory).startsWith('..') && !directory.replaceAll('\\', '/').includes('/.worktrees/'))
assert.ok(profiles[values.profile])
assert.ok(values.viewport === 'all' || VIEWPORTS[values.viewport])
assert.notEqual(process.env.NAV_E2E_HEADED, '1')
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }).trim()
const html = await fetch(values.url).then((response) => response.text())
assert.equal(html.includes('@vite/client'), false, 'Use the stamp-verified production preview; no server is started')
const entry = /<script[^>]+src="([^"]+\.js)"/.exec(html)?.[1]
assert.ok(entry)
const asset = await fetch(new URL(entry, values.url)).then((response) => response.arrayBuffer())
const assetSha256 = createHash('sha256').update(Buffer.from(asset)).digest('hex')
assert.equal(assetSha256, values['asset-sha256'], 'Served entry must match its external build receipt')
await mkdir(directory, { recursive: true })
const report = { evaluatorRevision: git('rev-parse', 'HEAD'), evaluatorTree: git('rev-parse', 'HEAD^{tree}'),
  evaluatorDirty: Boolean(git('status', '--porcelain')), productRevision: values['product-revision'],
  productTree: git('rev-parse', `${values['product-revision']}^{tree}`), asset: { entry, sha256: assetSha256 },
  profile: { name: values.profile, ...profiles[values.profile] }, host: hostSnapshot(), cells: [],
  proof: 'actual product surfaces, controlled HTTP/SSE and explicit existing-layer inert state',
  limitations: ['No real API/UOA/SQL authority or latency acceptance.',
    'Explicit inert control proves covered-owner behavior; root must separately drive real navigation/Back.',
    'Browser photographs and physical draft/scroll assertions supplement rather than replace exact-query unit controls.'] }
const save = () => writeFile(resolve(directory, 'result.json'), `${JSON.stringify(report, null, 2)}\n`)
const browser = await launchBrowser()
report.browser = browser.version()
try {
  for (const viewport of values.viewport === 'all' ? ['desktop', 'phone'] : [values.viewport]) {
    for (const surface of ['activity', 'history', 'replies']) {
      const settings = VIEWPORTS[viewport]
      const context = await browser.newContext({ viewport: { width: settings.width, height: settings.height },
        hasTouch: settings.hasTouch, deviceScaleFactor: 2, locale: 'en-GB' })
      const fixture = await installGlobalGapFixture(context)
      const page = await context.newPage()
      page.setDefaultTimeout(30_000)
      page.setDefaultNavigationTimeout(120_000)
      const ledger = new RequestLedger()
      const detach = ledger.attach(page)
      const cell = { surface, viewport, status: 'running', host: hostSnapshot(), screenshots: [], states: [] }
      const cdp = await context.newCDPSession(page)
      await cdp.send('Network.enable')
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: profiles[values.profile].cpuRate })
      const { latency, downloadThroughput, uploadThroughput } = profiles[values.profile]
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput, uploadThroughput })
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      const shot = async (state) => {
        await waitForStackSettled(page)
        const filename = `${surface}-${viewport}-${state}.png`
        await page.screenshot({ path: resolve(directory, filename), animations: 'disabled' })
        cell.screenshots.push(filename)
      }
      const draftSuffix = `draft:${surface === 'history' ? 'composer' : 'reply'}:${surface === 'history'
        ? fixture.channels[0].id : fixture.rootId}`
      const snapshot = async (state) => {
        const dom = await page.evaluate((suffix) => ({
          privateBodyPresent: document.body.textContent.includes('PERF07 private '),
          draft: document.querySelector('[data-perf07-draft]')?.textContent ?? null,
          storedDrafts: Object.keys(localStorage).filter((key) => key.endsWith(':' + suffix))
            .map((key) => JSON.parse(localStorage.getItem(key)).text),
          scrollTop: document.querySelector('[data-perf07-scroll]')?.scrollTop ?? null,
          scrollHeight: document.querySelector('[data-perf07-scroll]')?.scrollHeight ?? null,
          streams: window.__perf07GlobalGap.streams, frames: window.__perf07GlobalGap.frames,
          documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth,
        }), draftSuffix)
        const result = { state, ...dom, attempts: fixture.attempts.map((attempt) => ({ ...attempt })) }
        cell.states.push(result)
        return result
      }
      try {
        await page.goto(new URL(fixture.routes[surface], values.url).href, { waitUntil: 'domcontentloaded' })
        const marker = page.getByText(fixture.markers[surface], { exact: true }).filter({ visible: true }).last()
        await marker.waitFor()
        await page.waitForFunction(() => window.__perf07GlobalGap?.streams.includes('/api/events/stream'))
        await waitForStackSettled(page)
        const composer = page.locator('[contenteditable="true"]').filter({ visible: true })
        const editor = surface === 'activity' ? composer.first() : composer.last()
        await editor.fill(`PERF07 retained ${surface} draft`)
        await editor.evaluate((element) => element.setAttribute('data-perf07-draft', ''))
        await page.waitForFunction(({ suffix, text }) => Object.keys(localStorage)
          .some((key) => key.endsWith(':' + suffix) && JSON.parse(localStorage.getItem(key))?.text === text),
        { suffix: draftSuffix, text: `PERF07 retained ${surface} draft` })
        await marker.evaluate((element) => {
          const owner = element.closest('[data-phone-navigation-route]')
          if (!owner) throw new Error('No existing navigation layer owns this product surface')
          owner.setAttribute('data-perf07-cover', '')
          let scroller = element.parentElement
          while (scroller && !(getComputedStyle(scroller).overflowY.match(/auto|scroll/)
            && scroller.scrollHeight > scroller.clientHeight + 150)) scroller = scroller.parentElement
          if (!scroller) throw new Error('Fixture has no physical scroll range; draft/scroll proof would be empty')
          scroller.setAttribute('data-perf07-scroll', '')
          scroller.scrollTop = Math.min(117, scroller.scrollHeight - scroller.clientHeight)
        })
        const before = await snapshot('settled-before')
        assert.ok(before.privateBodyPresent && before.scrollTop > 0)
        await shot('settled-before')
        await page.locator('[data-perf07-cover]').evaluate((element) => element.setAttribute('inert', ''))
        await page.waitForTimeout(100) // explicit MutationObserver/React coverage settle, not readiness by network idle
        fixture.hold()
        const start = fixture.attempts.length
        await page.evaluate(() => window.__perf07GlobalGap.publish())
        await page.waitForTimeout(100)
        assert.equal(fixture.attempts.length, start, 'covered body observers do not fetch; global projections may')
        await page.locator('[data-perf07-cover]').evaluate((element) => element.removeAttribute('inert'))
        const kinds = surface === 'activity' ? ['activity'] : surface === 'history' ? ['history'] : ['root', 'replies']
        await page.waitForFunction(() => document.querySelector('[data-perf07-cover]')?.hasAttribute('inert') === false)
        for (const kind of kinds) {
          await new Promise((resolve, reject) => {
            const deadline = Date.now() + 30_000
            const timer = setInterval(() => {
              if (fixture.attempts.slice(start).some((attempt) => attempt.kind === kind)) {
                clearInterval(timer); resolve()
              } else if (Date.now() > deadline) { clearInterval(timer); reject(new Error(`Missing held ${kind} read`)) }
            }, 10)
          })
        }
        const held = await snapshot('held-reveal')
        await shot('held-reveal')
        assert.equal(held.privateBodyPresent, false, 'no missed-disclosure body may paint while owning proofs are held')
        assert.deepEqual(held.storedDrafts, [before.draft], 'the existing exact composer draft survives body withholding')
        if (held.draft !== null) assert.equal(held.draft, before.draft, 'a surviving composer keeps its live buffer')
        assert.equal(held.scrollTop, before.scrollTop, 'physical scroll survives the held recovery frame')
        fixture.refuse()
        await page.waitForTimeout(300) // explicit refusal observation window; receipt states are also captured
        const refused = await snapshot('refused')
        await shot('refused')
        assert.equal(refused.privateBodyPresent, false, '403/404 cannot revive old bodies')
        assert.deepEqual(refused.storedDrafts, [before.draft])
        fixture.recoverRestricted()
        await page.reload({ waitUntil: 'domcontentloaded' })
        const recoveredEditors = page.locator('[contenteditable="true"]').filter({ visible: true })
        const recoveredEditor = surface === 'activity' ? recoveredEditors.first() : recoveredEditors.last()
        await recoveredEditor.waitFor()
        assert.equal(await recoveredEditor.textContent(), before.draft, 'the real composer restores its exact draft')
        await recoveredEditor.evaluate((element) => element.setAttribute('data-perf07-draft', ''))
        const recovered = await snapshot('fresh-restricted-reload')
        await shot('fresh-restricted-reload')
        assert.equal(recovered.privateBodyPresent, false)
        assert.deepEqual(errors, [])
        cell.status = 'passed'
      } catch (error) {
        cell.status = 'failed'
        cell.error = { name: error.name, message: error.message }
        await shot('failure').catch(() => {})
        process.exitCode = 1
      } finally {
        fixture.cleanup()
        await context.close()
        await detach()
        cell.requests = ledger.records
        cell.fixtureAttempts = fixture.attempts
        cell.pageErrors = errors
        report.cells.push(cell)
        await save()
      }
    }
  }
} finally { await browser.close(); await save() }

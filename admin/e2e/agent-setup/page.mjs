import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The agent page, whole, in the real components over the agent-setup fixture
 * (`&page=1`): About · Skills · To-dos · Sub-agents · Triggers · Advanced, and
 * the surfaces Advanced opens. Every state is photographed at 1280 and 390 px
 * into `AGENT_PAGE_EVIDENCE` (outside the checkout), and the journey a picture
 * cannot show is asserted: the strip, where a retired `?tab=` lands, Advanced's
 * rows opening their surface at an address of its own, and the way back.
 *
 * `AGENT_PAGE_PHASE=before` only photographs, with the tabs the page had
 * before, so one runner draws both halves of a before/after pair.
 */
const phase = process.env.AGENT_PAGE_PHASE ?? 'after'
const evidence = process.env.AGENT_PAGE_EVIDENCE
assert.ok(evidence, 'Set AGENT_PAGE_EVIDENCE to a directory outside the checkout')
const inside = relative(REPO_ROOT, resolve(evidence))
assert.ok(inside.startsWith('..') || isAbsolute(inside), 'Agent page screenshots must live outside the worktree')
assert.ok(['before', 'after'].includes(phase))
await mkdir(evidence, { recursive: true })
process.env.NESSIE_AGENT_SETUP_E2E_FIXTURE = '1'

const AGENT = '71000000-0000-4000-8000-000000000005'
const profile = `/admin/agents/${AGENT}`
const STRIP = ['About', 'Skills', 'To-dos', 'Sub-agents', 'Triggers', 'Advanced']
const AFTER_VIEWS = ['about', 'skills', 'todos', 'sub-agents', 'schedule', 'advanced', 'documents', 'memories',
  'access', 'activity']
const BEFORE_VIEWS = ['about', 'instructions', 'memories', 'skills', 'access', 'todos', 'sub-agents', 'schedule',
  'activity', 'settings']
const views = phase === 'after' ? AFTER_VIEWS : BEFORE_VIEWS
const only = process.env.AGENT_PAGE_ONLY?.split(',')

const server = await startAdmin({ reuseExisting: process.env.AGENT_PAGE_REUSE_ADMIN === '1' })
let browser
const shots = []
const problems = []
const failures = []
let warm = false
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('/@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      locale: 'en-GB', reducedMotion: 'reduce', viewport: { height: width === 390 ? 844 : 900, width },
    })
    const page = await context.newPage()
    page.setDefaultTimeout(60_000)
    page.setDefaultNavigationTimeout(300_000)
    page.on('pageerror', (error) => problems.push(`${width}: ${error.message}`))
    const consoleErrors = []
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })

    const open = async (at, extra = '') => {
      const query = `navigation=1&page=1&levels=three&at=${encodeURIComponent(at)}${extra ? `&${extra}` : ''}`
      await page.goto(`${ADMIN_URL}/e2e/agent-setup/index.html?${query}`)
      try {
        // A cold Vite transforms the fixture's whole module graph on first load.
        await page.locator('[data-testid^="agent-tab-"]').first().waitFor({ timeout: warm ? 45_000 : 300_000 })
        warm = true
      } catch {
        failures.push(`${width} ${at} ${extra}`)
        console.error('The agent page did not render', {
          at, console: consoleErrors.slice(-3).map((line) => line.slice(0, 300)), extra,
          text: (await page.evaluate(() => document.body.innerText)).slice(0, 400),
          unanswered: await page.evaluate(() => window.__agentSetupFixture?.unanswered ?? []),
        })
        return false
      }
      const closeDesigner = page.getByRole('button', { exact: true, name: 'Close Head of HR' })
      if (await closeDesigner.isVisible().catch(() => false)) await closeDesigner.click()
      return true
    }
    const shot = async (name) => {
      if (only && !only.some((part) => name.includes(part))) return
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(400)
      const path = resolve(evidence, `${phase}-${width}-${name}.png`)
      await page.screenshot({ animations: 'disabled', path })
      shots.push(path)
      if (phase === 'after') {
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          `${name} at ${width} px scrolls sideways`)
      }
      // The tab's own body scrolls, not the window: photograph its end too.
      const scrolled = await page.evaluate(() => {
        const body = document.querySelector('.admin-page-body')
        if (!body || body.scrollHeight <= body.clientHeight + 8) return false
        body.scrollTop = body.scrollHeight
        return true
      })
      if (scrolled) {
        await page.waitForTimeout(200)
        const end = resolve(evidence, `${phase}-${width}-${name}-end.png`)
        await page.screenshot({ animations: 'disabled', path: end })
        shots.push(end)
      }
    }
    const location = () => page.evaluate(() => {
      const { pathname, search } = window.__agentSetupRouter.state.location
      return `${pathname}${search}`
    })

    // Keep native-details controls mounted so closing the fold retains drafts;
    // gate the inventory reads rather than relying on the fold to unmount them.
    if (phase === 'after' && await open(profile, 'personal=1&current=personal')) {
      await page.locator('#agent-system-prompt').waitFor({ state: 'visible' })
      const more = page.getByTestId('agent-model-more')
      const inventoryReads = () => page.evaluate(() => window.__agentPageReads.filter(path =>
        ['/api/local-inference/hosts', '/api/executors'].includes(new URL(path, location.origin).pathname)))
      assert.deepEqual(await inventoryReads(), [], 'a closed local-model notice must not read inventories')
      assert.equal(await more.locator('#agent-custom-model').count(), 1, 'the draft control stays mounted')
      await more.locator('summary').click()
      await more.locator('#agent-custom-model').waitFor({ state: 'visible' })
      await page.waitForFunction(() => window.__agentPageReads.some(read =>
        new URL(read, location.origin).pathname === '/api/local-inference/hosts'))
      assert.ok(!(await inventoryReads()).some(path => new URL(path, ADMIN_URL).pathname === '/api/executors'),
        'a personal plan already names its computer through the host; it needs no computer directory')
      await more.locator('summary').click()
      assert.equal(await more.locator('#agent-custom-model').count(), 1, 'closing the fold retains its fields')
    }

    if (phase === 'after' && await open(profile)) {
      await page.locator('#agent-system-prompt').waitFor()
      const perAgentReads = () => page.evaluate(id => window.__agentPageReads.filter(path =>
        new URL(path, location.origin).pathname.startsWith(`/api/agents/${id}/`)), AGENT)
      assert.deepEqual(await perAgentReads(), [`/api/agents/${AGENT}/page`],
        'About opens with one per-agent transport request')
      assert.ok(!(await page.evaluate(() => window.__agentPageReads)).some(path =>
        ['/api/agents/models', '/api/inference/tiers'].includes(new URL(path, 'https://fixture.invalid').pathname)),
      'closed model pickers do not load catalogues')
      await page.locator('[role=tab]:visible').filter({ hasText: /^Advanced$/ }).click()
      await page.getByTestId('agent-tab-advanced').waitFor()
      await page.getByRole('tab', { exact: true, name: 'About' }).filter({ visible: true }).click()
      await page.locator('#agent-system-prompt').waitFor()
      assert.deepEqual(await perAgentReads(), [`/api/agents/${AGENT}/page`],
        'returning to About reuses every seeded member')
      await page.getByTestId('agent-store-read-boundary').scrollIntoViewIfNeeded()
      await page.waitForFunction(id => window.__agentPageReads.some(path =>
        new URL(path, location.origin).pathname === `/api/agents/${id}/store`), AGENT)
      const afterPublication = await perAgentReads()
      assert.equal(afterPublication.filter(path => path === `/api/agents/${AGENT}/store`).length, 1,
        'the publication section makes its one deferred read when first shown')
      await page.getByRole('tab', { exact: true, name: 'Advanced' }).filter({ visible: true }).click()
      await page.getByTestId('agent-tab-advanced').waitFor()
      await page.getByRole('tab', { exact: true, name: 'About' }).filter({ visible: true }).click()
      await page.locator('#agent-system-prompt').waitFor()
      assert.deepEqual(await perAgentReads(), afterPublication, 'a deferred publication result is also reused')
      await page.getByTestId('agent-model-more').locator('summary').click()
      const picker = page.locator('#agent-custom-model')
      if (await picker.isVisible()) {
        await picker.click()
        await page.waitForFunction(() => window.__agentPageReads.some(path =>
          new URL(path, location.origin).pathname === '/api/agents/models'))
      }
    }

    // Somebody who manages the agent: every tab, and every surface Advanced opens.
    for (const view of views) {
      if (await open(view === 'about' ? profile : `${profile}?tab=${view}`)) await shot(`manager-${view}`)
    }
    // A memory open beside the list, as a person reads one.
    if (phase === 'after' && await open(`${profile}?tab=memories`)) {
      const row = page.locator('[data-testid="memory-list"] button').first()
      // The list arrives after the tab does.
      if (await row.waitFor({ timeout: 20_000 }).then(() => true, () => false)) {
        await row.click()
        await shot('manager-memories-open')
      }
    }
    // The page's other readers and states, on the tabs where they differ.
    const cases = phase === 'after' ? [
      ['reader-about', profile, 'readonly=1'],
      ['reader-advanced', `${profile}?tab=advanced`, 'readonly=1'],
      ['reader-access', `${profile}?tab=access`, 'readonly=1'],
      ['builtin-about', profile, 'builtin=1'],
      ['builtin-advanced', `${profile}?tab=advanced`, 'builtin=1'],
      ['builtin-access', `${profile}?tab=access`, 'builtin=1'],
      ['helper-about', profile, 'state=helper'],
      ['working-about', profile, 'state=working'],
      ['attention-about', profile, 'state=attention'],
      ['todos-off', `${profile}?tab=todos`, 'state=todos-off'],
      ['instructions-loading', profile, 'docs=loading'],
      ['instructions-error', profile, 'docs=error'],
    ] : [
      ['reader-about', profile, 'readonly=1'],
      ['reader-settings', `${profile}?tab=settings`, 'readonly=1'],
      ['reader-access', `${profile}?tab=access`, 'readonly=1'],
      ['builtin-about', profile, 'builtin=1'],
      ['builtin-settings', `${profile}?tab=settings`, 'builtin=1'],
      ['builtin-access', `${profile}?tab=access`, 'builtin=1'],
      ['helper-about', profile, 'state=helper'],
      ['working-about', profile, 'state=working'],
      ['attention-about', profile, 'state=attention'],
      ['todos-off', `${profile}?tab=todos`, 'state=todos-off'],
      ['instructions-loading', `${profile}?tab=instructions`, 'docs=loading'],
      ['instructions-error', `${profile}?tab=instructions`, 'docs=error'],
    ]
    for (const [name, at, extra] of cases) {
      if (await open(at, extra)) await shot(name)
    }

    if (phase === 'after' && failures.length === 0) {
      // The strip, as tabs on a wide screen and as one dropdown on a narrow one.
      await open(profile)
      const strip = page.locator('[role="tablist"][aria-label="Agent sections"]:visible [role="tab"]')
      if (await strip.count() > 0) {
        // The strip keeps a hidden copy of itself to measure against.
        const labels = (await strip.allInnerTexts()).map((label) => label.trim()).filter(Boolean)
        assert.deepEqual([...new Set(labels)], STRIP, 'the agent page strip')
      } else {
        await page.getByRole('button', { exact: true, name: 'Agent sections' }).click()
        const options = (await page.getByRole('option').allInnerTexts()).map((label) => label.trim())
        assert.deepEqual(options, STRIP, 'the agent page strip')
        await page.keyboard.press('Escape')
      }
      // One filled button on the page: the header's.
      assert.equal(await page.locator('[data-testid="agent-tab-about"] .admin-button-primary').count(), 0)

      // A link written for a tab About absorbed opens About.
      for (const retired of ['settings', 'instructions']) {
        await open(`${profile}?tab=${retired}`)
        await page.getByTestId('agent-tab-about').waitFor()
        await page.locator('#agent-name').waitFor()
        await page.locator('#agent-system-prompt').waitFor()
      }
      // A link to a surface Advanced now holds opens that surface, under Advanced.
      for (const surface of ['access', 'memories', 'activity', 'documents']) {
        await open(`${profile}?tab=${surface}`)
        await page.getByTestId(`agent-tab-${surface}`).waitFor()
        await page.getByTestId('agent-advanced-back').waitFor()
      }

      // Advanced's row opens its surface at an address of its own, and the way back returns.
      await open(`${profile}?tab=advanced`)
      await page.getByTestId('agent-advanced-access').click()
      await page.getByTestId('agent-tab-access').waitFor()
      assert.equal(await location(), `${profile}?tab=access`)
      await page.getByTestId('agent-advanced-back').click()
      await page.getByTestId('agent-tab-advanced').waitFor()
      assert.equal(await location(), `${profile}?tab=advanced`)
      // Back, the app's own, leaves the surface for Advanced before it leaves the agent.
      await page.getByTestId('agent-advanced-memories').click()
      await page.getByTestId('agent-tab-memories').waitFor()
      await page.evaluate(() => window.__fixtureHistoryBack())
      await page.getByTestId('agent-tab-advanced').waitFor()
      assert.equal(await location(), `${profile}?tab=advanced`)
    }
    await context.close()
    console.log(`agent page at ${width} px: ${phase} pictures taken`)
  }
  assert.deepEqual(failures, [], 'every screen rendered')
  assert.deepEqual([...new Set(problems)], [], 'no page error')
  console.log(`Agent page ${phase} proofs:\n${shots.join('\n')}`)
} finally {
  if (problems.length > 0) console.error(`page problems:\n${[...new Set(problems)].join('\n')}`)
  await browser?.close()
  await stopProcess(server)
}

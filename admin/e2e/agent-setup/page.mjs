import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { agentWrites, fixtureState, pressHeaderAction } from './harness.mjs'
import { checkGmailDecision } from './gmail-decision.mjs'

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
      const closeDesigner = page.getByRole('button', { exact: true, name: 'Close Agent Designer' })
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
      // The card names only an approval. The live read supplies the agent, and opening
      // its list must not approve the template or lead through Advanced → Activity.
      const proposal = `${ADMIN_URL}/e2e/agent-setup/index.html?navigation=1&page=1&at=/template-approval`
      for (const at of ['/template-approval', '/mail-approval']) {
        await page.goto(`${ADMIN_URL}/e2e/agent-setup/index.html?navigation=1&page=1&state=approval-retry&at=${at}`)
        const card = page.getByTestId('approval-gate')
        await card.getByText('Approval details are no longer available.', { exact: true }).waitFor()
        assert.deepEqual(await card.getByRole('button').allTextContents(), ['Retry'])
        assert.equal(await page.getByText('Private mail preamble').count(), 0)
        await card.getByRole('button', { name: 'Retry' }).click()
        if (at === '/template-approval') {
          await card.getByTestId('approval-gate-open-subject').waitFor()
          assert.ok(await card.getByTestId('approval-gate-approve').isEnabled())
          assert.ok(await card.getByTestId('approval-gate-cancel').isEnabled())
        } else {
          await card.getByText('Expired', { exact: true }).first().waitFor()
          assert.equal(await card.getByRole('button').count(), 0)
          assert.equal(await page.getByText('Private mail preamble').count(), 0)
        }
        assert.deepEqual((await fixtureState(page)).writes.filter(write => write.path.includes('/approvals/')), [])
      }
      await page.goto(`${proposal}&state=missing-agent`)
      await page.getByTestId('approval-gate-approve').waitFor()
      assert.equal(await page.getByTestId('approval-gate-open-subject').count(), 0)
      await page.goto(proposal)
      await page.getByRole('button', { exact: true, name: 'Open to-dos' }).click()
      await page.getByTestId('agent-tab-todos').getByText('Review delayed deliveries', { exact: true }).waitFor()
      assert.equal(await location(), `${profile}?tab=todos`)
      assert.deepEqual((await fixtureState(page)).writes.filter(write => write.path.includes('/approvals/')), [])

      await checkGmailDecision(page)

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

      // The short description is also the subtitle on every tab. The server response
      // must reach it whether the person pauses, leaves the field or presses Enter.
      await page.locator('#agent-system-prompt').waitFor()
      const role = page.locator('#agent-role')
      const intro = page.getByTestId('agent-page-intro')
      const descriptions = ['Tracks parcels', 'Answers delivery questions', 'Checks delivery times']
      // A late assistant mount used to focus its composer. That blur also
      // saved the field and could make a broken pause look successful.
      const focus = await role.evaluateHandle(input => {
        const trace = { input, blur: null }
        input.addEventListener('blur', event => {
          const target = event.relatedTarget
          trace.blur = {
            id: target?.id, tag: target?.tagName,
            assistant: Boolean(target?.closest?.('[data-nessie-assistant-panel]')),
          }
        }, { once: true })
        return trace
      })
      await role.fill(descriptions[0])
      await intro.getByText(descriptions[0], { exact: true }).waitFor()
      const pause = await focus.evaluate(({ input, blur }) => ({
        blur, connected: input.isConnected, focused: input === document.activeElement,
        activeId: document.activeElement?.id, activeTag: document.activeElement?.tagName,
      }))
      await focus.dispose()
      assert.equal(pause.focused && !pause.blur, true,
        `the original description field must stay focused through the pause at ${width}px: ${JSON.stringify(pause)}`)
      await role.fill(descriptions[1])
      await page.locator('#agent-name').click()
      await intro.getByText(descriptions[1], { exact: true }).waitFor()
      await role.fill(descriptions[2])
      await role.press('Enter')
      await intro.getByText(descriptions[2], { exact: true }).waitFor()
      await role.blur()
      await shot('about-description')
      assert.deepEqual((await agentWrites(page)).map(write => write.body), descriptions.map(role => ({ role })))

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

      // Losing the names of categories does not remove the server's filter.
      const writing = '73000000-0000-4000-8000-000000000010'
      const skillLink = `${profile}?tab=skills&skillCategory=${writing}&skillQuery=Delivery`
      await open(skillLink, 'state=skill-categories-retry')
      const category = page.getByLabel('Category', { exact: true })
      const searchSkills = page.getByLabel('Search skills', { exact: true })
      const failedCategories = page.getByText('Could not load skill categories.')
      const delivery = page.getByText('Delivery replies', { exact: true })
      const otherSkill = page.getByText('Unslop', { exact: true })
      await failedCategories.waitFor()
      await delivery.waitFor()
      assert.equal(await category.inputValue(), writing)
      assert.equal(await category.locator('option:checked').textContent(), 'Writing')
      assert.equal(await otherSkill.count(), 0)
      await shot('skills-category-retry')
      await failedCategories.getByRole('button', { name: 'Retry' }).click()
      await category.locator('option:checked:enabled').waitFor({ state: 'attached' })
      assert.equal(await failedCategories.count(), 0)
      assert.equal(await category.inputValue(), writing)
      assert.equal(await searchSkills.inputValue(), 'Delivery')
      assert.equal(await delivery.isVisible(), true)
      assert.equal(await otherSkill.count(), 0)

      // Even without matching rows to supply the category name, the filter can be cleared.
      await open(`${profile}?tab=skills&skillCategory=${AGENT}&skillQuery=Delivery`, 'state=skill-categories-retry')
      await failedCategories.waitFor()
      await page.getByText('No skills match this search.').waitFor()
      assert.equal(await category.locator('option:checked').textContent(), 'Unavailable category')
      await category.selectOption({ label: 'All categories' })
      await delivery.waitFor()
      assert.equal(await searchSkills.inputValue(), 'Delivery')
      assert.equal(await otherSkill.count(), 0)
      await searchSkills.clear()
      await otherSkill.waitFor()
      assert.equal(await category.inputValue(), '')
      assert.deepEqual(await agentWrites(page), [])

      // Opening a technical log must distinguish a slow or failed read from a successful empty one.
      const log = page.getByTestId('agent-tool-log')
      const noCalls = log.getByText('No tool calls recorded for this agent yet.')
      await open(`${profile}?tab=activity`, 'state=activity-loading&docs=loading')
      await page.getByRole('status', { name: 'Loading helpers…' }).waitFor()
      await log.locator('summary').click()
      await log.getByRole('status', { name: 'Loading activity…' }).waitFor()
      assert.equal(await noCalls.count(), 0)

      // Keep instructions unavailable throughout so that a change of editor key cannot retry the reads.
      await open(`${profile}?tab=activity`, 'state=activity-retry&docs=error')
      await page.getByText('Could not load recent failures.').getByRole('button', { name: 'Retry' }).click()
      await page.getByTestId('agent-run-failures').getByText('The carrier lookup timed out.').first().waitFor()
      await log.locator('summary').click()
      await log.getByText("Couldn't load activity.").waitFor()
      assert.equal(await noCalls.count(), 0)
      await log.getByRole('button', { name: 'Retry' }).click()
      await log.getByText('kb_search', { exact: true }).waitFor()
      await log.getByText('failed', { exact: true }).waitFor()
      await log.getByText('42 ms', { exact: true }).waitFor()
      assert.equal(await log.getByText('active', { exact: true }).count(), 0)
      await shot('activity-recovered')
      await open(`${profile}?tab=activity`, 'docs=loading')
      await log.locator('summary').click()
      await noCalls.waitFor()
      const helpersTitle = page.getByText('Helpers it started', { exact: true })
      assert.equal(await helpersTitle.count(), 0)

      await open(`${profile}?tab=activity`, 'state=helpers-retry&docs=loading')
      const helperError = page.getByText('Could not load the helpers this agent started.')
      await helperError.waitFor()
      assert.equal(await helpersTitle.count(), 0)
      await log.locator('summary').click()
      await noCalls.waitFor()
      await helperError.getByRole('button', { name: 'Retry' }).click()
      await helpersTitle.waitFor()
      assert.equal(await helperError.count(), 0)
      const researcher = page.getByRole('button', { name: /Delivery researcher/ })
      assert.equal(await researcher.getByText('Check the delivery time', { exact: true }).count(), 1)
      const reviewer = page.getByRole('button', { name: /Carrier reviewer/ })
      assert.equal(await reviewer.getByText('Helper', { exact: true }).count(), 1)
      assert.equal(await noCalls.isVisible(), true, 'retrying the helpers keeps the tool log open')
      await shot('activity-helpers-recovered')

      // A read failure is not an empty page. A page without visible rows is not the end of history.
      await open(`${profile}?tab=activity`, 'state=message-retry&docs=loading')
      const details = page.getByTestId('agent-message-details')
      const restart = details.getByRole('button', { name: 'Restart from newest' })
      const retry = details.getByRole('button', { name: 'Retry' })
      const older = details.getByRole('button', { name: 'Next page' })
      const noVisible = details.getByText('No visible messages on this page', { exact: true })
      await details.locator('summary').click()
      await retry.waitFor()
      assert.equal(await restart.count(), 0)
      await retry.click()
      await noVisible.waitFor()
      assert.equal(await details.getByText('No recent messages for this agent yet.').count(), 0)
      await older.click()
      await restart.waitFor()
      assert.equal(await noVisible.count(), 0)
      await retry.click()
      await details.getByText('Older delivery update').waitFor()
      await details.getByRole('button', { name: 'Previous page' }).click()
      await restart.click()
      await noVisible.waitFor()
      assert.equal(await location(), `${profile}?tab=activity`)
      await older.click()
      await details.getByText('Older delivery update').waitFor()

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

      await open(profile, 'assistantFixture=1&designer=selection&current=mixed')
      await page.locator('#agent-system-prompt').waitFor()
      const rail = page.locator('[data-testid="help-rail"]:visible:not([hidden] *):not([inert] *)')
      const review = page.getByTestId('agent-tools-proposed')
      for (const decision of ['Discard', 'Apply']) {
        if (!await rail.isVisible()) await pressHeaderAction(page, 'Assistant')
        await rail.getByRole('tab', { name: 'Design Assistant', exact: true }).click()
        await rail.locator('textarea:visible').fill('Review the delivery tools')
        await rail.getByRole('button', { name: 'Send', exact: true }).click()
        await rail.getByText('Review the suggested tools under Access.', { exact: true }).last().waitFor()
        await rail.getByRole('button', { name: 'Send', exact: true }).waitFor()
        await rail.getByRole('button', { name: 'Hide help', exact: true }).click()
        await page.getByTestId('agent-tab-access').waitFor()
        await review.getByText(/switched 3 tools/).waitFor()
        await page.getByTestId('agent-advanced-back').click()
        await page.getByTestId('agent-advanced-access').click()
        await review.getByText(/switched 3 tools/).waitFor()
        assert.deepEqual(await agentWrites(page), [], 'no grants or ordinary saves before Apply')
        await review.getByRole('button', { name: decision, exact: true }).click()
        await review.waitFor({ state: 'hidden' })
      }
      await page.waitForFunction(id => window.__agentSetupFixture.writes.some(write =>
        write.path === `/api/v1/agents/${id}` && write.method === 'PUT'), AGENT)
      await page.waitForFunction(() =>
        document.querySelector('[data-testid="agent-tools-save-status"]')?.textContent === '')
      assert.deepEqual((await agentWrites(page)).map(write => write.body), [{
        toolPolicy: { web_fetch: false, web_search: false, http_fetch: false, file_read: false },
      }], 'the complete suggestion plus later changes leave the earlier web refusal in place')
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

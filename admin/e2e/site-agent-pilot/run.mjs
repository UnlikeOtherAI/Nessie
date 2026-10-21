import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve, relative, isAbsolute } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startSiteAgentFixture } from './fixture-server.mjs'

const directory = process.env.SITE_AGENT_PILOT_EVIDENCE_DIR
if (!directory) throw new Error('Set SITE_AGENT_PILOT_EVIDENCE_DIR outside the worktree.')
const inside = relative(REPO_ROOT, resolve(directory))
if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) throw new Error('Evidence must be outside the worktree.')
await mkdir(directory, { recursive: true })
const admin = await startSiteAgentFixture()
let browser
let activePage
const browserErrors = []
const invoke = (page, name, args = {}) => page.evaluate(async ({ name, args }) => {
  const tool = window.__siteAgentFixture.tools.get(`nessie_site_agent.${name}`)
  if (!tool) throw new Error(`Tool ${name} is not registered`)
  return tool.execute(args, { signal: new AbortController().signal })
}, { name, args })
const inspect = async (page) => {
  const result = await invoke(page, 'page_inspect')
  assert.equal(result.status, 'observed')
  return result.value
}
const ref = (snapshot, name) => {
  const control = snapshot.controls.find((control) => control.name === name)
  assert.ok(control, `Missing current-page control ${name}`)
  return control.ref
}
const openChat = async (page) => {
  await page.getByRole('button', { name: 'Help and chat', exact: true }).click()
  await page.getByRole('tab', { name: 'Chat', exact: true }).click()
  await page.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'))
  // The tab/router commit can finish after the textbox becomes visible. React
  // rewrites controlled input attributes on that final render, retiring refs.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}
const queue = (page, answers) => page.evaluate((answers) => window.__siteAgentFixture.answers.push(...answers), answers)
const send = async (page, message) => {
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(message)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}

try {
  const health = await fetch(`${ADMIN_URL}/e2e/site-agent-pilot/index.html`)
  assert.equal(health.status, 200)
  assert.ok((await health.text()).includes('type="module"'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    activePage = page
    const errors = []
    page.on('pageerror', (error) => { errors.push(error.message); browserErrors.push(error.message) })
    page.on('console', (message) => { if (message.type() === 'error') browserErrors.push(message.text()) })
    await page.goto(`${ADMIN_URL}/e2e/site-agent-pilot/index.html`)
    await page.getByRole('heading', { name: 'Site agents', exact: true }).waitFor()
    await page.waitForFunction(() => window.__siteAgentFixture?.tools.size === 8)
    await openChat(page)
    const initial = await inspect(page)
    assert.ok(initial.controls.length > 0, `Chat must still inspect the current page at ${width}px`)
    const serialized = JSON.stringify(initial)
    for (const secret of ['Hidden page secret', 'Retained page secret', 'Private content secret', 'Password secret',
      'Card secret', 'Card field', 'Hidden option secret', 'Private option secret', 'Ask me to help']) {
      assert.equal(serialized.includes(secret), false, `Inspection disclosed ${secret}`)
    }
    const clicked = await invoke(page, 'page_click', { ref: ref(initial, 'Press counter') })
    assert.equal(clicked.status, 'dispatched', JSON.stringify(clicked))
    await page.getByTestId('fixture-count').filter({ hasText: '1' }).waitFor()
    let snapshot = await inspect(page)
    assert.equal((await invoke(page, 'page_fill', { fields: [{ ref: ref(snapshot, 'Draft name'), value: 'Reviewed' }] })).status,
      'dispatched')
    assert.equal(await page.getByRole('textbox', { name: 'Draft name', exact: true }).inputValue(), 'Reviewed')
    snapshot = await inspect(page)
    assert.equal((await invoke(page, 'page_select', { ref: ref(snapshot, 'Queue'), value: 'hidden-secret' })).status, 'failed')
    assert.equal((await invoke(page, 'page_select', { ref: ref(snapshot, 'Queue'), value: 'later' })).status, 'dispatched')
    assert.equal(await page.getByRole('combobox', { name: 'Queue', exact: true }).inputValue(), 'later')
    snapshot = await inspect(page)
    const staleRef = ref(snapshot, 'Press counter')
    await page.getByRole('textbox', { name: 'Draft name', exact: true }).fill('Changed by person')
    // A product DOM mutation retires every snapshot; a stale click cannot silently rebind.
    await page.evaluate(() => document.querySelector('[data-testid="fixture-count"]').setAttribute('data-revision', '2'))
    assert.equal((await invoke(page, 'page_click', { ref: staleRef })).status, 'failed')

    await openChat(page)
    await queue(page, [{ reply: 'Opening the page help.', action: { name: 'help_show', arguments: { mode: 'help' } } },
      { reply: 'The help explains how to prepare a draft.' }])
    await send(page, 'Show this page’s help.')
    await page.waitForFunction(() => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent === 'Help')
    await page.getByRole('tab', { name: 'Chat', exact: true }).click()
    await page.getByText('The help explains how to prepare a draft.', { exact: true }).waitFor()
    await queue(page, [{ reply: 'Here is a reusable procedure.',
      procedureCandidate: 'Choose the queue on this page, then open Review draft.' }])
    await send(page, 'Remember the procedure for this page.')
    await page.getByRole('button', { name: 'Save procedure', exact: true }).click()
    await page.getByText('Procedure saved.', { exact: true }).waitFor()
    const save = await page.evaluate(() => window.__siteAgentFixture.saves.at(-1))
    assert.ok(save.page.instanceId)
    assert.equal(save.pageEpoch, save.page.epoch)
    assert.ok(save.observationId)
    assert.ok(!save.page.text.includes('Remember the procedure'))
    await page.screenshot({ path: resolve(directory, `chat-teaching-${width}.png`), fullPage: true })

    await invoke(page, 'help_show', { mode: 'help' })
    await page.getByRole('tab', { name: 'Help', exact: true }).waitFor()
    assert.equal(await page.getByRole('tab', { name: 'Help', exact: true }).getAttribute('aria-selected'), 'true')
    assert.equal(await page.getByRole('tab', { name: 'Chat', exact: true }).getAttribute('aria-selected'), 'false')
    await page.screenshot({ path: resolve(directory, `help-${width}.png`), fullPage: true, animations: 'disabled' })
    await page.getByRole('button', { name: 'Hide help', exact: true }).click()
    await page.waitForTimeout(400)
    snapshot = await inspect(page)
    await invoke(page, 'page_click', { ref: ref(snapshot, 'Review draft') })
    await page.getByRole('dialog', { name: 'Review draft', exact: true }).waitFor()
    // Playwright considers an opacity-zero dialog visible. The page observer
    // correctly excludes it until its actual entrance animation has painted.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'))
    const modal = await inspect(page)
    assert.ok(modal.text.includes('Only this dialog is readable'), JSON.stringify(modal))
    assert.equal(modal.text.includes('Prepare a draft using'), false)
    assert.equal(modal.controls.some((control) => control.name === 'Press counter'), false)
    const finished = await invoke(page, 'page_click', { ref: ref(modal, 'Finish review') })
    assert.equal(finished.status, 'dispatched', JSON.stringify(finished))
    await page.getByRole('dialog', { name: 'Review draft', exact: true }).waitFor({ state: 'hidden' })

    await openChat(page)
    await queue(page, [{ reply: 'Opening projects with an old-page fact.',
      action: { name: 'page_click', arguments: { ref: 'fixture-replaced' } }, target: 'Open projects' },
    { reply: 'Projects is open.' }])
    await send(page, 'Take me to projects.')
    await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor()
    await page.waitForFunction(() => window.__siteAgentFixture.requests.at(-1)?.page.routeTemplate === '/projects')
    const afterNavigation = await page.evaluate(() => window.__siteAgentFixture.requests.at(-1))
    assert.equal(afterNavigation.messages.some((message) => message.content.includes('old-page fact')), false)
    assert.equal(afterNavigation.messages[0].content, 'Take me to projects.')
    await openChat(page)
    await page.getByText('Projects is open.', { exact: true }).waitFor()
    await page.getByRole('tab', { name: 'Help', exact: true }).click()
    await page.getByText('This page has no written help yet. Choose Chat to ask for help.', { exact: true }).waitFor()
    assert.equal(await page.getByRole('tab', { name: 'Help', exact: true }).getAttribute('aria-selected'), 'true')
    await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'))
    await page.screenshot({ path: resolve(directory, `fallback-help-${width}.png`),
      fullPage: true, animations: 'disabled' })
    await page.getByRole('tab', { name: 'Chat', exact: true }).click()
    await page.evaluate(() => window.__siteAgentFixture.team())
    await page.waitForTimeout(100)
    await openChat(page)
    assert.equal(await page.getByRole('log').innerText(), '')
    await page.evaluate(() => window.__siteAgentFixture.navigate('/unsupported'))
    await page.waitForFunction(() => window.__siteAgentFixture.tools.size === 0)
    assert.deepEqual(errors, [])
    await page.close()
  }
  // The in-page registry still runs the chat in browsers without native WebMCP.
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(`${ADMIN_URL}/e2e/site-agent-pilot/index.html?native=absent`)
  await openChat(page)
  await queue(page, [{ reply: 'Ready without native WebMCP.' }])
  await send(page, 'Help me on this page.')
  await page.getByText('Ready without native WebMCP.', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => 'modelContext' in document), false)
  await page.close()
  console.log(`Site agent pilot current-page, drawer, teaching and retirement flows passed. Evidence: ${directory}`)
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    const recent = await activePage.evaluate(() => window.__siteAgentFixture?.requests.slice(-3).map((request) => ({
      routeTemplate: request.page.routeTemplate, epoch: request.page.epoch, result: request.result,
      message: request.messages.at(-1)?.content,
    }))).catch(() => undefined)
    console.error(`Recent page actions: ${JSON.stringify(recent)}`)
  }
  if (activePage && !activePage.isClosed()) await activePage.screenshot({
    path: resolve(directory, 'pilot-failure.png'), animations: 'disabled',
  }).catch(() => undefined)
  console.error(`Site agent pilot failure. Browser: ${browserErrors.slice(-12).join('\n')}\nVite: ${admin.output().slice(-6000)}`)
  throw error
} finally {
  await browser?.close()
  await admin.close()
}

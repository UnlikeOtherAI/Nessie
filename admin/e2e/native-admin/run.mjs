// Exercise the production router, queries and wire with a simulated installed
// shell. Device tests cover the SwiftUI and Compose controls separately.
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { tsImport } from 'tsx/esm/api'
import { startMailReaderSession } from '../connected-mail/fixtures.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkWorkflows } from './workflows.mjs'
import { checkOriginalSession } from './original-session.mjs'
import { checkAgentDetail } from './agent-detail.mjs'
import { checkNewAgent } from './new-agent.mjs'
import { checkAutomations } from './automations.mjs'
import { checkTriggers } from './triggers.mjs'
import { checkPeople } from './people.mjs'
import { checkBilling } from './billing.mjs'
import { checkOrganisation } from './organisation.mjs'
import { checkSecurity } from './security.mjs'
import { checkSignatures } from './signature.mjs'
import { checkMailboxSetup } from './connect-mailbox.mjs'
import { checkModels } from './models.mjs'
import { checkModelPlan } from './model-plan.mjs'
import { checkModelProfiles } from './model-profiles.mjs'
import { checkSkills } from './skills.mjs'
import { checkAnnouncements } from './announcements.mjs'
import { checkPush } from './push.mjs'
import { checkCloudBrowsers } from './cloud-browsers.mjs'
import { checkTools } from './tools.mjs'
import { checkUsage } from './usage.mjs'
import { checkPricing } from './pricing.mjs'
import { checkBatch } from './batch.mjs'
import { checkPhoneNumbers } from './phone-numbers.mjs'
import { checkGoogle } from './google.mjs'
import { checkAccessRules } from './access-rules.mjs'
import { checkAppearance } from './appearance.mjs'
import { checkProfile } from './profile.mjs'
import { checkComputers } from './computers.mjs'
import { checkAppDetail } from './app-detail.mjs'
import { checkApps } from './apps.mjs'
import { checkPublishing } from './publishing.mjs'
import { checkMailbox } from './mailbox.mjs'
import { checkTodos } from './todos.mjs'
import { checkTemplates } from './templates.mjs'
import { opensInSettings } from './settings.mjs'
import { checkLinkedAgents, checkLinkedSettings } from './linked-pages.mjs'
import { createNativeAdminFixtures } from '../navigation/native-admin-fixtures.mjs'

// Mirror the installed shell. A handwritten subset can silently send a new screen back to the web.
const { NATIVE_ADMIN_PAGES, nativeAdminPage } = await tsImport('@nessie/screen-bar', import.meta.url)
const nativeAdmin = Object.keys(NATIVE_ADMIN_PAGES)
const layouts = [
  ['android', 'phone', 390], ['android', 'tablet', 1024], ['ios', 'phone', 390], ['ios', 'ipad', 1024],
  ['ios', 'large-phone-landscape', 960],
].map(([platform, formFactor, width]) => ({ platform, formFactor, width, received: new Set() }))

function installBridge({ platform, formFactor, nativeAdmin }) {
  window.__nessieNativeChatEpoch = 1
  window.__nessieNativeShell = {
    app: 'nessie', platform, formFactor, fileExport: true, chatApiOrigin: location.origin,
    nativeAdmin,
    ...(formFactor === 'large-phone-landscape' ? { nativeClients: ['inbox'], chatPreview: 2 }
      : platform === 'ios' ? { nativeStack: 1, chatPreview: 2, nativeClients: ['inbox'] } : { androidPages: 2 }),
  }
  const dispatch = (name, detail) => window.dispatchEvent(new CustomEvent('nessie:' + name, { detail }))
  window.fixtureLeaked = false
  window.probe = { addresses: [], chunks: [], screen: {}, act(owner, id, value) {
    dispatch('native-chat-navigation', { owner, id, value })
  } }
  const probe = window.probe
  window.ReactNativeWebView = { postMessage(raw) {
    const message = JSON.parse(raw)
    if (message.type === 'nessie:chat-preview') {
      if (['AB12CD34', 'fixture-selection', 'fixture-authorization'].some(marker => raw.includes(marker))) {
        window.fixtureLeaked = true
      }
      if (message.destination) {
        probe.addresses.push(message.destination.address)
        if (platform === 'ios' && formFactor !== 'ipad' && message.destination.kind === 'chat'
          && message.destination.address.startsWith('/admin/') &&
          (!message.destination.clientsStack || message.destination.clientsSplit !== false)) {
          throw new Error('Admin must retain the full-width phone stack in both orientations')
        }
      }
      if (message.token && message.path?.startsWith('/admin/') && probe.owner !== message.owner) {
        probe.screen = {}
        probe.path = null
        probe.owner = message.owner
      }
      if (message.adminScreen && message.owner === probe.owner) {
        Object.assign(probe, JSON.parse(message.adminScreen))
        // A URL alone cannot prove the installed shell received a presentation.
        if (probe.path !== probe.reported && (probe.screen.sessionView
          || probe.screen.items.some(item => item.kind !== 'loading'))) {
          probe.reported = probe.path
          void window.recordAdminPresentation(probe.path)
        }
        // Delay the Android first frame to catch any duplicate hosted controller underneath it.
        if (platform !== 'android' || !location.pathname.endsWith('/conversations')) {
          queueMicrotask(() => probe.act(message.owner, 'ready', ''))
        }
      }
    } else if (message.type === 'nessie:file-export' && message.action !== 'cancel') {
      if (message.action === 'begin') {
        probe.chunks = []
        probe.filename = message.filename
      }
      if (message.action === 'chunk') probe.chunks.push(message.base64)
      queueMicrotask(() => dispatch('native-file-export-result', { id: message.id, step: message.step,
        outcome: message.action === 'finish' ? 'finished' : 'ready' }))
    }
  } }
}

async function check(browser, { platform, formFactor, width, received }, flowCheck) {
  // The native cache has its own install/restart suite. Keep this fixture's
  // intercepted responses authoritative across every navigation in the flow.
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: true, locale: 'en-GB',
    serviceWorkers: 'block' })
  const fixtures = createNativeAdminFixtures()
  const errors = []
  const page = await context.newPage()
  await page.exposeFunction('recordAdminPresentation', path => {
    const key = nativeAdminPage(path)
    if (key) received.add(key)
  })
  const failedScripts = []
  const faults = []
  const outstanding = new Set()
  const requests = []
  page.on('request', request => {
    outstanding.add(request)
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/')) requests.push(path)
  })
  page.on('requestfinished', request => outstanding.delete(request))
  page.on('requestfailed', request => outstanding.delete(request))
  page.on('response', response => {
    if (response.status() >= 400 && response.request().resourceType() === 'script') {
      failedScripts.push([new URL(response.url()).pathname, response.status()])
    }
  })
  page.on('console', event => {
    if (event.type() !== 'error' || event.text().startsWith('Failed to load resource:')) return
    faults.push(event.text().slice(0, 450))
    if (faults.length > 4) faults.shift()
  })
  page.on('requestfailed', request => {
    if (request.resourceType() === 'script' && request.failure()?.errorText !== 'net::ERR_ABORTED') {
      failedScripts.push([new URL(request.url()).pathname, request.failure()?.errorText])
    }
  })
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) console.log('Admin route', platform, formFactor, new URL(frame.url()).pathname)
  })
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(120_000)
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(startMailReaderSession, 'en-GB')
  await page.addInitScript(installBridge, { platform, formFactor, nativeAdmin })
  await page.route('**/api/**', async route => {
    try {
      await fixtures.respond(route, route.request())
    } catch (error) {
      // Report missing fixtures against the current flow without terminating the
      // process before the other layouts can finish.
      errors.push(error.message)
      await route.abort().catch(() => {})
    }
  })
  const command = async (id, choice, activate = false, payload) => {
    const handle = await page.waitForFunction(({ id, choice, activate, payload }) => {
      const { owner, revision, screen } = window.probe
      const item = (screen.sheet ?? screen).items?.find(row => row.id === id)
      const run = choice ? item?.choices?.find(entry => entry.id === choice)?.run : item?.run
      if (!run || !owner) return false
      const value = revision + ':' + run + (payload === undefined ? '' : ':' + JSON.stringify(payload))
      // A query settling between two Playwright calls can replace the command table.
      if (activate) window.probe.act(owner, 'admin', value)
      return { owner, value }
    }, { id, choice, activate, payload })
    return handle.jsonValue()
  }
  const send = action => page.evaluate(({ owner, value }) => window.probe.act(owner, 'admin', value), action)
  const form = (id, fields) => command(id, undefined, true, fields)
  const tap = async (id, choice) => command(id, choice, true)
  const notice = id => page.waitForFunction(id => window.probe.screen.sheet?.items.some(row => row.id === id), id)
  const visible = id => page.waitForFunction(id => window.probe.screen.items?.some(row => row.id === id), id)
  try {
    if (flowCheck) {
      fixtures.access.operator = true
      await flowCheck({ platform, page, tap, command, form, send, visible, notice, fixtures, base: ADMIN_URL })
      assert.deepEqual(errors, [])
      console.log('PASS Admin bridge', platform, formFactor, flowCheck.name)
      return
    }
    await page.goto(ADMIN_URL + '/admin/agents', { waitUntil: 'domcontentloaded', timeout: 120_000 })
    const old = await command(fixtures.agent.id, 'delete')
    await tap('scope', 'mine')
    await page.waitForFunction(() => window.probe.screen.items?.some(row => row.id === 'empty'))
    await send(old)
    assert.equal(await page.evaluate(() => !!window.probe.screen.sheet), false)
    await tap('scope', 'shared')
    await tap(fixtures.agent.id, 'delete')
    const stale = await command('confirm')
    await tap('download')
    await notice('download-error')
    await send(stale)
    await tap('download')
    await notice('started')
    const result = await page.evaluate(() => {
      const { filename, chunks, screen } = window.probe
      return { filename, chunks, notice: screen.sheet.items.find(row => row.id === 'started') }
    })
    assert.equal(result.filename, 'Studio assistant.zip')
    assert.equal(result.notice.tone, undefined)
    assert.match(result.notice.label, /open the saved ZIP/)
    const archive = await JSZip.loadAsync(Buffer.concat(result.chunks.map(chunk => Buffer.from(chunk, 'base64'))),
      { checkCRC32: true })
    assert.deepEqual(Object.keys(archive.files), ['First proof.md'])
    assert.equal(await archive.file('First proof.md').async('string'), fixtures.body)
    await tap('cancel')
    await page.waitForFunction(() => !window.probe.screen.sheet)
    assert.deepEqual(fixtures.stats, { deletes: 0, exports: 2 })
    await tap(fixtures.agent.id, 'delete')
    await tap('confirm')
    await page.waitForFunction(() => !window.probe.screen.sheet && window.probe.screen.items.some(row => row.id === 'empty'))
    assert.equal(fixtures.stats.deletes, 1)
    const visit = async address => {
      await page.goto(ADMIN_URL + '/admin/advanced/' + address, { waitUntil: 'domcontentloaded', timeout: 120_000 })
      // Separate the cold Vite module load from the deadline for a control on a mounted screen.
      await page.waitForFunction(() => !!window.probe?.owner, undefined, { timeout: 90_000 })
    }
    await visit('debug')
    await visible('denied')
    await visit('tool-feedback')
    await visible('denied')
    await visit('health')
    await visible('denied')
    await visit('telemetry')
    await visible('denied')
    await visit('agent-templates')
    await visible('denied')
    await visit('agent-templates/desk?tab=after')
    await visible('denied')
    await visit('agent-templates/desk/agents/finder')
    await visible('denied')
    assert.equal(fixtures.access.protectedReads, 0)
    fixtures.access.operator = true
    await visit('debug')
    await notice('issue')
    await tap('close')
    await visible('create')
    await tap('create')
    await notice('issue')
    assert.ok(requests.every(path => !path.includes('debug-login/')))
    await checkTemplates({ page, visit, visible, tap, command, send, notice, fixtures })
    await visit('health')
    await visible('unavailable')
    await tap('redraw')
    await notice('charge')
    await tap('cancel')
    await page.waitForFunction(() => !window.probe.screen.sheet)
    assert.equal(fixtures.access.redraws, 0)
    await visit('tool-feedback')
    await tap(fixtures.report.id)
    await visible('expected')
    await tap('group')
    await visible('explanation')
    assert.ok(new URL(page.url()).searchParams.get('similarTo') === fixtures.report.id)
    await visit('telemetry')
    await visible('token-model')
    await visible('connector-connectorType')
    await visible('file-upload')
    await visible('outcome-completed')
    await tap('by', 'run')
    await visible('token-runId')
    await tap('connectorBy', 'operation')
    await visible('connector-operation')
    await visible('token-runId')
    const caseAddress = 'safeguarding/' + fixtures.review.id
    await visit('safeguarding')
    await visible('denied')
    await visit(caseAddress)
    await visible('denied')
    assert.equal(fixtures.access.caseReads, 0)
    fixtures.access.reviewer = true
    await visit(caseAddress)
    await visible('error')
    assert.equal(fixtures.access.conversationReads, 0)
    fixtures.access.refuseCase = false
    await visit('safeguarding')
    await visible('unchecked')
    await tap(fixtures.review.id)
    await visible('message-0')
    assert.equal(fixtures.access.conversationReads, 1)
    const submit = async note => {
      const next = await command('submit')
      await send({ ...next, value: next.value + ':' + JSON.stringify({ note }) })
    }
    await submit(' ')
    await visible('choose')
    assert.deepEqual(fixtures.access.decisions, [])
    await tap('decision', 'closed_no_action')
    await visible('help')
    await submit('  Checked the example.  ')
    await visible('decided')
    assert.deepEqual(fixtures.access.decisions, [
      { decision: 'closed_no_action', note: 'Checked the example.', conversation: 'keep_withheld' },
    ])
    const computers = ADMIN_URL + '/admin/computers/'
    await page.goto(computers + 'sessions', { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => window.probe?.screen?.sessionView === 'catalog')
    const navigate = value => page.evaluate(path => window.probe.act(window.probe.owner, 'navigate', path), value)
    const historyLength = await page.evaluate(() => history.length)
    await navigate('/admin/computers/sessions?source=codex')
    await page.waitForFunction(() => window.probe.path?.endsWith('/sessions?source=codex'))
    assert.equal(await page.evaluate(() => history.length), historyLength)
    await navigate('/admin/computers/' + fixtures.agent.id + '/sessions/print?source=codex')
    await page.waitForFunction(() => window.probe?.screen?.sessionView === 'detail')
    await page.goBack()
    await page.waitForFunction(() => window.probe.screen.sessionView === 'catalog' && location.search === '?source=codex')
    await page.goto(ADMIN_URL + '/admin/personal/notifications', { waitUntil: 'domcontentloaded' })
    await tap('pushEnabled')
    await visible('preference-error')
    assert.deepEqual(fixtures.changes, [{ pushEnabled: false }])
    assert.equal(await page.evaluate(() => window.probe.screen.items.find(row => row.id === 'pushEnabled').checked), true)
    await tap('quiet')
    await visible('start')
    await page.waitForFunction(() => !window.probe.screen.items.some(row => row.id === 'saving'))
    const changeTime = await command('start')
    const nextTime = await page.evaluate(() => new Date(2024, 0, 1, 21, 30).getTime())
    await send({ ...changeTime, value: changeTime.value + ':' + nextTime })
    await page.waitForFunction(next => window.probe.screen.items.some(row => row.id === 'start'
      && Number(row.value) === next) && !window.probe.screen.items.some(row => row.id === 'saving'), nextTime)
    assert.deepEqual(Object.keys(fixtures.changes.at(-1)), ['pushQuietHours'])
    assert.equal(fixtures.changes.at(-1).pushQuietHours.start, '21:30')
    assert.equal(fixtures.changes.at(-1).pushQuietHours.end, '07:00')
    await opensInSettings({ page, base: ADMIN_URL }, 'notifications')
    const supervisor = fixtures.supervision
    const conversations = ADMIN_URL + '/admin/people/' + supervisor.member + '/conversations?conversation='
    const painted = () => page.evaluate(() => window.probe.act(window.probe.owner, 'ready', ''))
    const beforeReader = requests.length
    supervisor.admin = false
    await page.goto(conversations + supervisor.thread)
    await visible('denied')
    await painted()
    assert.deepEqual(supervisor.reads, [])
    supervisor.admin = true
    await page.goto(conversations + supervisor.hidden)
    await visible('thread-0')
    assert.equal(await page.getByTestId('supervised-conversations-page').count(), 0)
    await painted()
    assert.deepEqual(supervisor.reads, ['/conversations'])
    assert.equal(await page.evaluate(() => !!window.probe.screen.sheet), false)
    await tap('memories')
    await notice('memory-0')
    await notice('service')
    await page.goto(conversations + supervisor.thread)
    await notice('readonly')
    await painted()
    await notice('message-0-file-0')
    const projected = await page.evaluate(() => JSON.stringify(window.probe.screen))
    assert.ok(projected.includes('An example proof.'))
    assert.ok(!projected.includes('SENTINEL'))
    assert.ok(!projected.includes(supervisor.thread))
    await tap('message-0-file-0')
    await page.waitForFunction(() => window.probe.filename === 'proof.txt' && window.probe.chunks.length)
    assert.equal(supervisor.fileReads.length, 1)
    assert.deepEqual(supervisor.reads.filter(part => part.endsWith('/attachments')),
      ['/conversations/' + supervisor.thread + '/messages/' + supervisor.message + '/attachments'])
    assert.ok(!requests.slice(beforeReader).includes('/api/v1/identity/people'),
      'The native reader must not mount the web People roster while awaiting its first frame')
    fixtures.todos.active = true
    await checkTodos({ page, tap, visible, command, send, notice, fixtures, base: ADMIN_URL })
    fixtures.todos.active = false
    await checkMailbox({ page, tap, visible, command, send, notice, fixtures, base: ADMIN_URL })
    fixtures.mail.enabled = false
    await checkPublishing({ page, tap, visible, command, send, notice, fixtures, base: ADMIN_URL })
    fixtures.publishing.active = false
    assert.deepEqual(errors, [])
    console.log('PASS Admin bridge', platform, formFactor, 'filters, stale commands, retry, ZIP contents, cancel, delete, restricted reads, health, feedback, telemetry, safeguarding, computer sessions, notifications, template edits, supervisor reader, checklists, mail folders, publishing')
  } catch (error) {
    console.error('Admin bridge check failed', flowCheck?.name, platform, formFactor, errors.slice(0, 2), failedScripts.slice(-3), faults)
    console.error('Last API routes and outstanding requests', requests.slice(-8),
      [...outstanding].slice(-8).map(request => new URL(request.url()).pathname))
    const diagnostic = page.evaluate(() => ({ path: location.pathname, mounted: !!window.probe?.owner,
        root: document.getElementById('root')?.childElementCount,
        scripts: performance.getEntriesByType('resource').length, ready: document.readyState,
        items: window.probe?.screen?.items?.map(item => item.id),
        sheet: window.probe?.screen?.sheet?.items?.map(item => item.id), text: document.body.innerText.slice(0, 90) })).catch(() => 'Page closed')
    console.error(await Promise.race([diagnostic, new Promise(resolve => {
      setTimeout(() => resolve('Renderer stopped responding'), 3000)
    })]))
    console.error(String(error.stack ?? error).slice(0, 720))
    throw error
  } finally { await context.close() }
}

const server = await startAdmin({ reuseExisting: false })
try {
  const browser = await launchBrowser()
  try {
    const failures = []
    const flows = [
      checkOriginalSession, checkAgentDetail, checkWorkflows, checkNewAgent, checkAutomations, checkTriggers,
      checkPeople, checkBilling, checkOrganisation, checkSecurity, checkAppDetail, checkAccessRules,
      checkAppearance, checkProfile, checkComputers, checkSignatures, checkMailboxSetup, checkGoogle, checkBatch,
      checkModels, checkModelPlan, checkModelProfiles, checkSkills, checkAnnouncements, checkPhoneNumbers,
      checkUsage, checkApps, checkPricing, checkCloudBrowsers, checkPush, checkTools,
      checkLinkedAgents, checkLinkedSettings, null,
    ]
    const requested = process.argv.slice(2)
    const selected = requested.length ? flows.filter(flow => requested.includes(flow?.name ?? 'navigation')) : flows
    if (requested.length && selected.length !== requested.length) throw new Error('Unknown or duplicate Admin flow')
    for (const flowCheck of selected) {
      for (const layout of layouts) {
        try {
          await check(browser, layout, flowCheck)
        } catch (error) {
          failures.push(error)
        }
      }
    }
    for (const { platform, formFactor, received } of layouts) {
      const missing = nativeAdmin.filter(key => !received.has(key))
      console.log('Admin presentations', platform, formFactor, received.size, 'of', nativeAdmin.length)
      if (!requested.length && missing.length) {
        const details = platform + ' ' + formFactor + ' missing Admin presentations ' + missing.join(', ')
        console.error(details)
        failures.push(new Error(details))
      }
    }
    if (failures.length) throw new AggregateError(failures, 'Admin bridge checks failed')
  } finally { await browser.close() }
} finally { await stopProcess(server) }

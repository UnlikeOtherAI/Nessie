// Exercise the production router, queries and wire with a simulated installed
// shell. Device tests cover the SwiftUI and Compose controls separately.
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { startMailReaderSession } from '../connected-mail/fixtures.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createNativeAdminFixtures } from '../navigation/native-admin-fixtures.mjs'

function installBridge({ platform, formFactor }) {
  window.__nessieNativeChatEpoch = 1
  window.__nessieNativeShell = {
    app: 'nessie', platform, formFactor, fileExport: true, chatApiOrigin: location.origin,
    nativeAdmin: ['agents', 'toolFeedback', 'feedbackReport', 'opsHealth', 'computerSessions', 'computerSession',
      'safeguarding', 'safeguardingCase', 'telemetry', 'notifications', 'templateMember', 'newTemplateMember'],
    ...(platform === 'ios' ? { nativeStack: 1, chatPreview: 2 } : { androidPages: 2 }),
  }
  const dispatch = (name, detail) => window.dispatchEvent(new CustomEvent('nessie:' + name, { detail }))
  window.probe = { chunks: [], screen: {}, act(owner, id, value) {
    dispatch('native-chat-navigation', { owner, id, value })
  } }
  const probe = window.probe
  window.ReactNativeWebView = { postMessage(raw) {
    const message = JSON.parse(raw)
    if (message.type === 'nessie:chat-preview') {
      if (message.token && message.path?.startsWith('/admin/')) probe.owner = message.owner
      if (message.adminScreen && message.owner === probe.owner) {
        Object.assign(probe, JSON.parse(message.adminScreen))
        queueMicrotask(() => probe.act(message.owner, 'ready', ''))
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

async function check(browser, platform, formFactor, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: true, locale: 'en-GB' })
  const fixtures = createNativeAdminFixtures()
  const errors = []
  const page = await context.newPage()
  page.setDefaultTimeout(35_000)
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(startMailReaderSession, 'en-GB')
  await page.addInitScript(installBridge, { platform, formFactor })
  await page.route('**/api/**', route => fixtures.respond(route, route.request()))
  const command = async (id, choice) => {
    const handle = await page.waitForFunction(({ id, choice }) => {
      const { owner, revision, screen } = window.probe
      const item = (screen.sheet ?? screen).items?.find(row => row.id === id)
      const run = choice ? item?.choices?.find(entry => entry.id === choice)?.run : item?.run
      return run && { owner, value: revision + ':' + run }
    }, { id, choice })
    return handle.jsonValue()
  }
  const send = action => page.evaluate(({ owner, value }) => window.probe.act(owner, 'admin', value), action)
  const tap = async (id, choice) => send(await command(id, choice))
  const notice = id => page.waitForFunction(id => window.probe.screen.sheet?.items.some(row => row.id === id), id)
  try {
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
    const visit = address => page.goto(ADMIN_URL + '/admin/advanced/' + address, { waitUntil: 'domcontentloaded' })
    const visible = id => page.waitForFunction(id => window.probe.screen.items?.some(row => row.id === id), id)
    await visit('tool-feedback')
    await visible('denied')
    await visit('health')
    await visible('denied')
    await visit('telemetry')
    await visible('denied')
    await visit('agent-templates/desk/agents/finder')
    await visible('denied')
    assert.equal(fixtures.access.protectedReads, 0)
    fixtures.access.operator = true
    const submitMember = async values => {
      const action = await command('save')
      const fields = await page.evaluate(() => Object.fromEntries(window.probe.screen.items
        .filter(item => item.form === 'member' && item.value !== undefined).map(item => [item.id, item.value])))
      await send({ ...action, value: action.value + ':' + JSON.stringify({ ...fields, ...values }) })
    }
    await visit('agent-templates/desk/agents/lead')
    await visible('save')
    assert.equal(await page.evaluate(() => window.probe.screen.items.some(row => row.id === 'remove')), false)
    await visit('agent-templates/desk/agents/finder')
    await tap('settings')
    await visible('setting-todosEnabled')
    await tap('tools')
    await visible('tools-toolsOn')
    await tap('remove')
    await notice('warning')
    await tap('cancel-remove')
    await page.waitForFunction(() => !window.probe.screen.sheet)
    assert.deepEqual(fixtures.templateWrites, [])
    await submitMember({ name: 'Researcher' })
    await visible('invalid')
    const edit = fixtures.templateWrites[0]
    assert.equal(edit.revision, 4)
    const finder = edit.package.agents.find(item => item.id === 'finder')
    assert.equal(finder.name, 'Researcher')
    assert.deepEqual(finder.tools, { on: ['read'], off: ['write'] })
    assert.deepEqual(finder.settings, { todosEnabled: true })
    await visit('agent-templates/desk/add-agent')
    await submitMember({})
    await visible('invalid')
    assert.equal(fixtures.templateWrites.length, 1)
    await tap('add-link')
    await visible('purpose-1')
    await tap('unlink-0')
    await page.waitForFunction(() => !window.probe.screen.items.some(item => item.id === 'purpose-0'))
    await tap('from-1', 'lead')
    await page.waitForFunction(() => window.probe.screen.items.some(item => item.id === 'from-1' && item.selected === 'lead'))
    await submitMember({ name: 'Proofreader', role: 'Proofreading', instructions: 'Check spelling.', 'purpose-1': 'Review.' })
    await page.waitForFunction(() => window.probe.screen.items.some(item => item.id === 'invalid')
      && !window.probe.screen.items.some(item => item.error))
    const added = fixtures.templateWrites[1]
    assert.equal(added.revision, 4)
    assert.deepEqual(added.package.team.at(-1), { from: 'lead', to: 'proofreader', purpose: 'Review.' })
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
    assert.deepEqual(errors, [])
    console.log('PASS Admin bridge', platform, formFactor, 'filters, stale commands, retry, ZIP contents, cancel, delete, restricted reads, health, feedback, telemetry, safeguarding, computer sessions, notifications, template edits')
  } catch (error) {
    console.error('Admin bridge check failed', platform, formFactor, errors.slice(0, 2),
      await page.evaluate(() => ({ path: location.pathname, mounted: !!window.probe?.owner,
        items: window.probe?.screen?.items?.map(item => item.id),
        sheet: window.probe?.screen?.sheet?.items?.map(item => item.id), text: document.body.innerText.slice(0, 90) })))
    throw error
  } finally { await context.close() }
}

const server = await startAdmin({ reuseExisting: false })
try {
  const browser = await launchBrowser()
  try {
    for (const [platform, tablet] of [['android', 'tablet'], ['ios', 'ipad']]) {
      await check(browser, platform, 'phone', 390)
      await check(browser, platform, tablet, 1024)
    }
  } finally { await browser.close() }
} finally { await stopProcess(server) }

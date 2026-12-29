import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { channels, createSidebarMenuFixtures, ids } from './fixtures.mjs'
import { verifyMessageSearch } from './message-search.mjs'
import { verifyConversationStars } from './conversation-stars.mjs'

const server = await startAdmin()
const browser = await launchBrowser()
try {
  let canManage = true
  let deletions = 0
  const updates = []
  const restricted = channels.map(room => ({ ...room, viewerCanManage: false }))
  const fixtures = createSidebarMenuFixtures()
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'en-GB' })
  page.setDefaultTimeout(30_000)
  page.setDefaultNavigationTimeout(45_000)
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/messaging/channels/' + ids.watercooler + '/notifications' && route.request().method() === 'PATCH') {
      updates.push(route.request().postDataJSON().muted)
      await fixtures.respond(route)
    } else if (path.startsWith('/api/v1/messaging/channels/' + ids.watercooler + '/webhooks')) {
      if (route.request().method() === 'DELETE') deletions++
      await route.fulfill({ json: { data: [{ id: ids.exec, channelId: ids.watercooler, name: 'Demo feed',
        tokenHint: 'demo', createdAt: '2026-11-25T00:00:00Z', lastUsedAt: null, createdBy: null }] } })
    } else if (path === '/api/v1/messaging/channels' && !canManage) await route.fulfill({ json: { data: restricted } })
    else await fixtures.respond(route)
  })
  await page.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'sidebar-menus-fixture')
    window.__nessieNativeShell = { formFactor: 'phone', platform: 'ios', channelPanels: 1 }
    window.__nessieNativeChatEpoch = 1
    window.testPanels = new Map()
    window.ReactNativeWebView = { postMessage: raw => {
      const msg = JSON.parse(raw)
      if (msg.type !== 'nessie:channel-panel') return
      if (msg.retire) window.testPanels.delete(msg.owner)
      else window.testPanels.set(msg.owner, msg)
    } }
  })
  const panel = async (id, selected) => (await page.waitForFunction(args =>
    [...window.testPanels.values()].find(s => s.model.id === args.id
      && (args.selected === undefined || s.model.controls[0]?.selected === args.selected)),
    { id, selected })).jsonValue()
  const signal = (name, snapshot, id) => page.evaluate(({ name, owner, epoch, revision, id }) => {
    const detail = { owner, epoch, revision, id }
    window.dispatchEvent(new CustomEvent('nessie:panel-' + name, { detail }))
  }, { name, owner: snapshot.owner, epoch: snapshot.epoch, revision: snapshot.revision, id })
  const choose = async (snapshot, id) => {
    await signal('presented', snapshot)
    await signal('command', snapshot, id)
  }
  await page.goto(ADMIN_URL + '/channels/' + ids.watercooler + '/info/members')
  const sections = await panel('conversation-details')
  assert.deepEqual(sections.model.controls.map(item => item.id),
    ['general', 'people', 'agents', 'notifications', 'responses', 'automations', 'webhooks'])
  // A real client acknowledges each layout revision. The initial navigation animation may publish several.
  await page.waitForFunction(() => {
    const snapshot = [...window.testPanels.values()].find(entry => entry.model.id === 'conversation-details')
    if (!snapshot) return false
    const { owner, epoch, revision } = snapshot
    const detail = { owner, epoch, revision, id: 'notifications' }
    window.dispatchEvent(new CustomEvent('nessie:panel-presented', { detail }))
    window.dispatchEvent(new CustomEvent('nessie:panel-command', { detail }))
    return new URLSearchParams(location.search).get('section') === 'notifications'
  })
  const toggle = await panel('switch', false)
  await signal('command', toggle, 'toggle')
  await signal('presented', toggle)
  await signal('command', { ...toggle, revision: toggle.revision - 1 }, 'toggle')
  await signal('command', { ...toggle, epoch: toggle.epoch + 1 }, 'toggle')
  await signal('command', toggle, 'unknown')
  await signal('command', toggle, 'toggle')
  const changed = await panel('switch', true)
  assert.deepEqual(updates, [true])
  await choose(changed, 'toggle')
  await panel('switch', false)
  assert.deepEqual(updates, [true, false])
  await page.goto(ADMIN_URL + '/channels/' + ids.watercooler + '/info/members/add')
  await page.getByRole('textbox').last().fill('Jakub')
  assert.ok((await panel('action')).model.controls.some(control => control.role === 'add'))
  const webhookUrl = ADMIN_URL + '/channels/' + ids.watercooler + '/info?section=webhooks'
  await page.goto(webhookUrl)
  await page.getByText('Demo feed', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Delete', exact: true }).scrollIntoViewIfNeeded()
  await page.waitForFunction(() => {
    const match = [...window.testPanels.values()].find(entry =>
      entry.model.id === 'action' && entry.model.controls[0]?.label === 'Delete')
    if (match) {
      const detail = { owner: match.owner, revision: match.revision, epoch: match.epoch, id: 'activate' }
      window.dispatchEvent(new CustomEvent('nessie:panel-presented', { detail }))
      window.dispatchEvent(new CustomEvent('nessie:panel-command', { detail }))
    }
    return Boolean(document.querySelector('[role="alertdialog"], [role="dialog"]'))
  })
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(deletions, 0)
  canManage = false
  await page.reload()
  await page.getByText(/Only members of this channel/).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Delete', exact: true }).count(), 0)
  assert.equal(await page.evaluate(() => [...window.testPanels.values()].some(entry =>
    entry.model.controls.some(control => control.label === 'Delete'))), false)
  console.log('Passed webhook confirmation, cancellation and restricted membership.')
  console.log('Passed iPhone Details sections, mute and unmute, stale receipts and the native add-person action.')
  const conversation = '/channels/' + ids.watercooler
  await page.goto(ADMIN_URL + conversation + '/search')
  const search = page.getByPlaceholder('Search messages in this channel')
  await search.fill('meeting')
  assert.equal(new URL(page.url()).pathname, conversation + '/search')
  await search.press('Escape')
  await page.waitForURL(url => url.pathname === conversation)
  await search.waitFor({ state: 'hidden' })
  await verifyMessageSearch(browser)
  await verifyConversationStars(browser)
} finally {
  await browser.close()
  await stopProcess(server)
}

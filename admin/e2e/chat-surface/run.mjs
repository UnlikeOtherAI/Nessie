// With DATABASE_URL set to a freshly migrated, disposable loopback database:
// pnpm --filter @nessie/admin test:e2e:chat-surface
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, databaseUrl } from '../navigation/lib/config.mjs'
import { seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { launcherLabel, resultTitle, resultUrl, retiredTitle, withChatFixture } from './fixture.mjs'
import { seedChatRecords } from './record-fixture.mjs'
import { compareTickets, openDocuments } from './record-interactions.mjs'
import { exerciseMentionDelivery } from './mention-delivery.mjs'

const row = (page, message) => page.locator(`article[data-message-id="${message.id}"]`)
const once = async (locator) => {
  await locator.waitFor()
  assert.equal(await locator.count(), 1)
}

async function visit(page, fixture, adjustHistory) {
  const history = url => url.pathname === `/api/v1/messaging/threads/${fixture.threadId}/messages`
  let messages
  // Capture the initial history. Later refreshes can finish normally when this tab closes.
  await page.route(history, async route => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    assert.equal(response.status(), 200)
    const json = await response.json()
    if (adjustHistory) adjustHistory(json.data)
    messages = new Map(json.data.map(message => [message.id, message]))
    await route.fulfill({ response, json })
  }, { times: 1 })
  await Promise.all([
    page.waitForResponse(response => response.request().method() === 'GET' && history(new URL(response.url())),
      { timeout: 120_000 }),
    page.goto(`${ADMIN_URL}/channels/${fixture.channel.id}`, { waitUntil: 'domcontentloaded' }),
  ])
  assert.ok(messages, 'the channel loaded its message history')
  return messages
}

async function assertMixed(page, fixture, messages, theme) {
  const envelope = messages.get(fixture.mixed.id)?.chatSurface
  assert.equal(envelope?.version, '1.0', 'the message history API supplies the surface')
  const surface = envelope.createSurface
  assert.equal(surface.catalogId, 'nessie.works:chat/v1')
  assert.equal(surface.surfaceId, `message/${fixture.mixed.id}`)
  assert.deepEqual(surface.dataModel.source, { messageId: fixture.mixed.id, threadId: fixture.threadId })
  const root = surface.components.find(node => node.id === 'root')
  assert.equal(root.component, 'Column')
  assert.equal(root['@catalogId'], 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json')
  const children = root.children.map(id => surface.components.find(node => node.id === id))
  assert.deepEqual(children.map(node => node.component), ['MessageReference', 'IntegrationResults', 'SearchResults'])
  for (const node of children) assert.deepEqual(node.source, { '@path': '/source' })

  const mixed = row(page, fixture.mixed)
  await once(mixed)
  await once(mixed.getByText('Release summary', { exact: true }))
  const searchLink = mixed.getByRole('link', { name: resultTitle, exact: true })
  await once(searchLink)
  assert.equal(await searchLink.getAttribute('href'), resultUrl)
  const notes = mixed.getByRole('link', { name: 'Read release notes' })
  await once(notes)
  assert.equal(await notes.getAttribute('href'), 'https://example.org/notes')
  assert.equal(await mixed.getByText(launcherLabel, { exact: true }).count(), 0)
  assert.equal(await mixed.getByText(fixture.mixed.content, { exact: true }).count(), 0)
  await page.locator(`html[data-theme="${theme}"]`).waitFor()
  // Sample the painted background beneath the result text inside the row.
  const paper = await searchLink.evaluate(link => {
    const canvas = document.createElement('canvas').getContext('2d')
    for (let node = link; node && node.tagName !== 'ARTICLE'; node = node.parentElement) {
      canvas.clearRect(0, 0, 1, 1)
      canvas.fillStyle = getComputedStyle(node).backgroundColor
      canvas.fillRect(0, 0, 1, 1)
      const rgba = Array.from(canvas.getImageData(0, 0, 1, 1).data)
      if (rgba[3] === 255) return rgba.slice(0, 3)
    }
    return []
  })
  assert.ok(paper.length === 3 && Math.min(...paper) >= 245, `${theme} card background: ${paper}`)
  const reference = mixed.getByTestId('message-ref-chip')
  await once(reference)
  const partOrder = await mixed.locator('[data-testid="message-ref-chip"], a[href]').evaluateAll((elements, searchUrl) =>
    elements.map(el => el.getAttribute('data-testid') ?? el.getAttribute('href'))
      .filter(value => ['message-ref-chip', 'https://example.org/notes', searchUrl].includes(value)), resultUrl)
  assert.deepEqual(partOrder, ['message-ref-chip', 'https://example.org/notes', resultUrl])
  assert.ok((await reference.innerText()).includes(fixture.earlier.content))
  await reference.click()
  await page.locator(`#msg-${fixture.earlier.id}.admin-msg-highlight`).waitFor()
}

async function assertHistorical(page, fixture) {
  for (const message of fixture.historical) {
    const historical = row(page, message)
    await once(historical.getByText(message.content, { exact: true }))
    assert.equal(await historical.getByRole('link').count(), 0)
    assert.equal(await historical.getByTestId('document-ref-chip').count(), 0)
    assert.equal(await historical.getByTestId('gmail-draft-card').count(), 0)
    assert.equal(await historical.getByText(retiredTitle, { exact: true }).count(), 0)
  }
  const list = row(page, fixture.unavailable).getByTestId('task-list-card')
  await once(list.getByText(/1 ticket here isn't shown/i))
  assert.equal(await list.getByRole('listitem').count(), 0)
}

async function openTranscriptPage(context, fixture, theme, obsoleteReads) {
  const { page, errors } = await context.newPage()
  // Keep the matrix local to this reader. The real session still supplies
  // the actor, selected team and every other preference.
  await page.route(url => url.pathname === '/api/auth/me', async route => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    const json = await response.json()
    json.data.user.preferences = { ...json.data.user.preferences, theme }
    await route.fulfill({ response, json })
  })
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if ([`/api/v1/comms/gmail/drafts/${fixture.draftId}`, `/api/v1/tasks/${fixture.taskId}`].includes(pathname)) {
      obsoleteReads.push(pathname)
    }
  })
  return { page, errors }
}

async function exercise(browser, seed, fixture, name, theme) {
  const context = await openViewportContext(browser, { name, token: seed.token })
  try {
    const obsoleteReads = []
    const allowedPage = await openTranscriptPage(context, fixture, theme, obsoleteReads)
    await fixture.grant()
    const allowed = await visit(allowedPage.page, fixture)
    await assertMixed(allowedPage.page, fixture, allowed, theme)
    await assertHistorical(allowedPage.page, fixture)
    await once(row(allowedPage.page, fixture.future).getByRole('link', { name: resultTitle }))
    await once(row(allowedPage.page, fixture.voice).locator('.chat-surface-part').getByText(fixture.voice.content, { exact: true }))

    // Revoke this reader's private-source membership while keeping the
    // transcript open to them. Also simulate an unknown catalog and a stale voice node.
    await fixture.revoke()
    // Reread in the same signed-in context. A request already in flight in the
    // first tab cannot be mistaken for the new transcript.
    assert.deepEqual(allowedPage.errors, [])
    await allowedPage.page.close()
    const { page, errors } = await openTranscriptPage(context, fixture, theme, obsoleteReads)
    const denied = await visit(page, fixture, messages => {
      const future = messages.find(message => message.id === fixture.future.id)
      future.chatSurface.createSurface.catalogId = 'nessie.works:chat/future'
      const voice = messages.find(message => message.id === fixture.voice.id)
      assert.ok(voice.chatSurface.createSurface.components.some(node => node.component === 'VoiceCall'))
      voice.metadata.voiceCall = {}
    })
    const withheld = denied.get(fixture.mixed.id)
    assert.equal(withheld.restricted, true)
    assert.equal(withheld.content, '')
    assert.equal(withheld.metadata, undefined)
    assert.equal(withheld.chatSurface, undefined)
    const mixed = row(page, fixture.mixed)
    await once(mixed.getByTestId(`restricted-message-${fixture.mixed.id}`))
    assert.equal(await mixed.getByRole('link').count(), 0)
    assert.equal(await mixed.getByTestId('message-ref-chip').count(), 0)
    assert.equal(await mixed.getByText('Release summary', { exact: true }).count(), 0)
    const voice = row(page, fixture.voice)
    await once(voice.getByText(fixture.voice.content, { exact: true }))
    assert.equal(await voice.locator('.chat-surface-part').count(), 0)
    const fallback = row(page, fixture.future)
    await once(fallback.getByText(fixture.future.content, { exact: true }))
    assert.equal(await fallback.getByRole('link').count(), 0)
    assert.deepEqual(obsoleteReads, [], 'retired presenters never fetch their resources')
    assert.deepEqual(errors, [])
    console.log(`Chat surface passed on ${name}, ${theme}`)
  } finally {
    await context.close()
  }
}

async function exerciseRecords(browser, prisma, seed, fixture) {
  const records = await seedChatRecords(prisma, seed, fixture)
  const context = await openViewportContext(browser, { name: 'phone', token: seed.token })
  try {
    const { page, errors } = await context.newPage()
    const messages = await visit(page, fixture)
    const documentMessage = messages.get(records.documents.id)
    assert.deepEqual(documentMessage.metadata.referenceList, { schemaVersion: 1, kind: 'documents' })
    const serialized = JSON.stringify(documentMessage)
    for (const { id, title } of records.pages) {
      assert.ok(!serialized.includes(id) && !serialized.includes(title), 'transcript must omit private document locators and titles')
    }
    assert.ok(!serialized.includes('Press run instructions'))
    await compareTickets(page, row(page, records.tickets).getByTestId('task-list-card'), records,
      { token: seed.token, threadId: fixture.threadId })
    await openDocuments(page, row(page, records.documents).getByTestId('reference-list'), records, seed.token)
    assert.deepEqual(errors, [])
    console.log('Chat ticket shortlist, concurrent priority edit and document share revocation passed on phone')
  } finally {
    await context.close()
  }
}

const database = new URL(databaseUrl() || 'about:blank')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname), 'use a disposable loopback database')
const prisma = new PrismaClient()
let api, admin, browser
try {
  assert.equal(await prisma.user.count(), 0, 'use a freshly migrated, unbootstrapped database')
  api = await startApi({ reuseExisting: false, readyTimeoutMs: 420_000 })
  const seed = await seedTeam(api)
  admin = await startAdmin({ reuseExisting: false, env: { NESSIE_CHAT_SURFACE_E2E_FIXTURE: '1' } })
  browser = await launchBrowser()
  await withChatFixture(prisma, seed, async fixture => {
    for (const name of ['desktop', 'phone']) {
      for (const theme of ['daylight', 'midnight']) await exercise(browser, seed, fixture, name, theme)
    }
    await exerciseRecords(browser, prisma, seed, fixture)
  })
  await exerciseMentionDelivery(browser, prisma, seed)
} finally {
  await browser?.close()
  await prisma.$disconnect()
  await stopProcess(admin)
  await stopProcess(api)
}

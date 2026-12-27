import { checkRecovery } from './recovery.check.mjs'
import { mailAccountIds } from './journeys.mjs'
import assert from 'node:assert/strict'
import { get } from 'node:http'
import test from 'node:test'
import { checkDirectory, checkFirstEmail, checkMailbox, checkOutbox } from './journeys.check.mjs'
import { nativeStatus, renewAfter, signInWithCode, startFixture } from '../tablet-native/fixture-server.mjs'
import { checkActivity, checkNewsletterDraft, checkRecordTask } from './families.check.mjs'
import { CUSTOMER_PICTURE_URL } from '../../../admin/e2e/comms/customer-pictures.mjs'

async function accountFixture(t, scheduled = false) {
  const origin = await startFixture(t, {
    ANDROID_CHANNELS_FIXTURE: '1', ANDROID_WORK_FIXTURE: '1', ANDROID_WORK_SCHEDULED_STATUS: scheduled ? '1' : '0',
  })
  const headers = { authorization: 'Bearer connected-mail-e2e-token', 'content-type': 'application/json' }
  return async (path, method = 'GET', body) => {
    const response = await fetch(origin + '/api/v1/identity/' + path, { method, headers, body: JSON.stringify(body) })
    assert.equal(response.status, 200)
    return (await response.json()).data
  }
}

test('returning Account reads back manual availability and status changes', async t => {
  const api = await accountFixture(t)
  await api('presence/me', 'PUT', { state: 'away' })
  assert.equal((await api('presence')).users[0].state, 'away')
  const [item] = await api('statuses')
  assert.equal(item.isActive, false)
  await api('statuses/' + item.id + '/activate', 'POST', {})
  const [chosen] = await api('statuses')
  assert.equal(chosen.activeNow, true)
  assert.equal(chosen.isActive, true)
  await api('statuses/active', 'DELETE')
  assert.equal((await api('presence')).users[0].statusId, null)
})

test('clearing a manual choice leaves the scheduled status visible', async t => {
  const api = await accountFixture(t, true)
  const [scheduled] = await api('statuses')
  assert.equal(scheduled.isActive, false)
  assert.equal(scheduled.activeNow, true)
  await api('statuses/' + scheduled.id + '/activate', 'POST', {})
  assert.equal((await api('statuses'))[0].isActive, true)
  await api('statuses/active', 'DELETE')
  assert.deepEqual((await api('statuses'))[0], scheduled)
  assert.equal((await api('presence')).users[0].statusId, scheduled.id)
})

test('research presents persisted refusals and retains plans for viewers', async t => {
  const origin = await startFixture(t, { ANDROID_CHANNELS_FIXTURE: '1', ANDROID_WORK_FIXTURE: '1' })
  const headers = { 'content-type': 'application/json' }
  const base = origin + '/api/v1/integrations/products/deep-water/research-runs'
  const products = (await (await fetch(origin + '/api/v1/integrations/products')).json()).data
  assert.deepEqual(products[0].surfaces, [])
  assert.equal(products[0].research.state, 'ready')
  for (const [scenario, code] of [['budget', 'budget_exceeded'], ['identity', 'identity_required'],
    ['readonly', undefined], ['finished', undefined]]) {
    await fetch(origin + '/__clients-fixture', { method: 'POST', headers: { 'x-clients-fixture': 'research-' + scenario } })
    const result = await fetch(base, { method: 'POST', headers, body: JSON.stringify({ topic: 'Paper', actionId: scenario }) })
    const { id } = (await result.json()).data
    const brief = (await (await fetch(base + '/' + id + '/brief')).json()).data
    assert.equal(brief.pendingAction?.error.code, code)
    assert.equal(brief.viewer.canEdit, Boolean(code))
    assert.equal(brief.pillars[1], 'Proofing costs')
    assert.equal(brief.settings.chapterDepth, 'detailed')
  }
})

test('assistant ownership, binding and announcement permissions are independent', async t => {
  const origin = await startFixture(t, { ANDROID_CHANNELS_FIXTURE: '1', ANDROID_WORK_FIXTURE: '1' })
  const headers = { authorization: 'Bearer connected-mail-e2e-token', 'content-type': 'application/json' }
  const api = (path, method = 'GET', body) => fetch(origin + '/api/v1/' + path,
    { method, headers, body: JSON.stringify(body) })
  const role = async name => {
    assert.equal((await fetch(origin + '/__clients-fixture', { method: 'POST',
      headers: { 'x-clients-fixture': 'room-' + name } })).status, 200)
  }
  const room = async () => (await (await api('messaging/channels')).json()).data[0]
  const first = await room()
  const path = 'messaging/channels/' + first.id
  const presence = path + '/personal-assistant'
  await fetch(origin + '/__clients-fixture', { method: 'POST', headers: { 'x-clients-fixture': 'lose-direct-receipt' } })
  const directory = (await (await api('identity/users')).json()).data
  const recipient = directory.find(person => person.displayName === 'Taylor')
  const audience = (await (await api(path + '/mention-audience?userIds=' + recipient.id)).json()).data
  assert.deepEqual(audience.outsiderUserIds, [recipient.id])
  const dm = (await (await api('messaging/dm/' + recipient.id, 'POST', {})).json()).data
  const send = (target, payload) => api('messaging/threads/' + target.defaultThreadId + '/messages', 'POST', payload)
  const source = { clientMessageId: crypto.randomUUID(), content: '@Taylor print' }
  const copy = { ...source, clientMessageId: crypto.randomUUID(), directTextRecipientId: recipient.id }
  assert.equal((await send(first, source)).status, 200)
  assert.equal((await send(dm, { ...copy, directTextRecipientId: undefined })).status, 403)
  assert.equal((await send(dm, { ...copy, directTextRecipientId: crypto.randomUUID() })).status, 403)
  assert.equal((await send(dm, copy)).status, 502)
  assert.equal((await send(first, source)).status, 200)
  assert.equal((await send(dm, copy)).status, 200)
  const delivered = (await (await fetch(origin + '/__clients-fixture')).json()).direct
  assert.deepEqual(delivered, { copies: 1, requests: 2, posts: 1 })
  assert.equal(first.viewerCanManage, true)
  assert.equal(first.viewerCanManageAgents, false)
  assert.equal((await api(presence, 'POST', {})).status, 200)
  assert.equal((await room()).personalAssistantPresences.length, 2)
  assert.equal((await api(presence, 'DELETE')).status, 200)
  assert.deepEqual((await room()).personalAssistantPresences, first.personalAssistantPresences)
  const settings = { mandatoryAnnouncements: true }
  assert.equal((await api(path, 'PATCH', settings)).status, 403)
  await role('team')
  assert.equal((await api(path, 'PATCH', settings)).status, 200)
  assert.equal((await room()).mandatoryAnnouncements, true)
  const agents = async () => (await (await api('agents?scope=all')).json()).data
  const binding = 'agents/' + (await agents())[1].id + '/bindings'
  assert.equal((await api(binding, 'POST', { channelId: first.id })).status, 403)
  await role('org')
  assert.equal((await api(binding, 'POST', { channelId: first.id })).status, 200)
  assert.deepEqual((await agents())[1].channelIds, [first.id])
  assert.equal((await api(binding + '/' + first.id, 'DELETE')).status, 200)
  assert.deepEqual((await agents())[1].channelIds, [])
})

test('Android personal mail requires confirmation for disclosures and preserves the mailbox after archive', async t => {
  const origin = await startFixture(t, { ANDROID_CHANNELS_FIXTURE: '1', ANDROID_WORK_FIXTURE: '1' })
  const headers = { authorization: 'Bearer connected-mail-e2e-token', 'content-type': 'application/json' }
  const read = async path => (await (await fetch(origin + path, { headers })).json()).data
  const post = (path, body) => fetch(origin + path, { method: 'POST', headers, body: JSON.stringify(body) })
  const list = '/api/v1/comms/mail/accounts/gmail/' + mailAccountIds.gmail + '/threads'
  const path = list + '/thread-1'
  const message = (await read(path)).messages[0]
  assert.deepEqual(message.cc, ['studio@example.invalid'])
  assert.equal(message.calendarInvite.location, 'Studio 3')
  const response = { inviteUid: message.calendarInvite.uid, messageId: message.id, response: 'accept' }
  await fetch(origin + '/__clients-fixture', { method: 'POST', headers: { 'x-clients-fixture': 'fail-rsvp' } })
  assert.equal((await post(path + '/calendar-rsvp', response)).status, 503)
  const reply = await post(path + '/calendar-rsvp', response)
  assert.equal((await reply.json()).data.conflicts[0].title, 'Paper samples')
  assert.equal((await read(path)).messages[0].calendarInvite.status, 'accepted')
  assert.equal((await read(list + '/thread-2')).messages[0].deliveryReport.finalRecipient, 'proofs@example.invalid')
  const [channel] = await read('/api/v1/messaging/channels')
  const [agent] = await read('/api/v1/agents')
  assert.equal(agent.channelIds[0], channel.id)
  const [project] = await read('/api/v1/tasks/projects')
  for (const [endpoint, body, confirmation] of [
    ['share-channel', { channelId: channel.id, includeExcerpt: true }, 'confirmSharedChannel'],
    ['send-to-finance', { messageId: message.id, attachmentIndex: 0 }, 'confirmSharedFinance'],
    ['create-ticket', { projectId: project.id, title: 'Proof' }, 'confirmSharedProject'],
  ]) {
    assert.equal((await post(path + '/' + endpoint, body)).status, 409)
    assert.equal((await post(path + '/' + endpoint, { ...body, [confirmation]: true })).status, 200)
  }
  const second = { messageId: message.id, attachmentIndex: 1, confirmSharedFinance: true }
  assert.equal((await (await post(path + '/send-to-finance', second)).json()).data.filename, 'print-mark.png')
  assert.equal((await post(path + '/share-channel', { channelId: channel.id, includeExcerpt: false })).status, 200)
  assert.equal((await post(list + '/organise', { threadIds: ['thread-1'], action: 'archive' })).status, 200)
  assert.deepEqual((await read(list)).items.map(row => row.id), ['thread-2'])
})

test('Android work fixture serves both PDF pages, calendar guests and a retryable receipt', async t => {
  const origin = await startFixture(t, { ANDROID_CHANNELS_FIXTURE: '1', ANDROID_WORK_FIXTURE: '1' })
  const headers = { authorization: 'Bearer connected-mail-e2e-token', 'content-type': 'application/json' }
  const read = async path => (await (await fetch(origin + path, { headers })).json()).data
  const path = '/api/v1/comms/mail/accounts/gmail/' + mailAccountIds.gmail + '/threads/thread-1'
  await fetch(origin + '/__clients-fixture', { method: 'POST', headers: { 'x-clients-fixture': 'page-mail' } })
  const list = path.slice(0, path.lastIndexOf('/'))
  const page = await read(list)
  assert.equal(page.items[0].id, 'thread-1')
  const next = list + '?cursor=' + page.nextCursor
  assert.equal((await read(next)).items[0].id, 'thread-2')
  await fetch(origin + '/__clients-fixture', { method: 'POST', headers: { 'x-clients-fixture': 'partial-mail' } })
  const flag = async threadIds => (await (await fetch(origin + list + '/organise', {
    method: 'POST', headers, body: JSON.stringify({ action: 'flag', threadIds }),
  })).json()).data
  assert.deepEqual(await flag(['thread-1', 'thread-2']), {
    updatedCount: 1, threadIds: ['thread-1'], failedThreadIds: ['thread-2'],
  })
  assert.equal((await read(list)).items[0].flagged, true)
  assert.equal(Boolean((await read(next)).items[0].flagged), false)
  assert.deepEqual((await flag(['thread-2'])).threadIds, ['thread-2'])
  assert.equal((await read(next)).items[0].flagged, true)
  const gmail = async () => (await read('/api/v1/comms/mail/accounts')).find(row => row.id === mailAccountIds.gmail)
  for (const action of ['disable-mail', 'enable-mail']) {
    await fetch(origin + '/__clients-fixture', { method: 'POST', headers: { 'x-clients-fixture': action } })
    assert.equal((await gmail()).canRead, action === 'enable-mail')
  }
  const mail = await read(path)
  const pdf = await fetch(origin + mail.messages[0].attachments[0].downloadPath, { headers })
  assert.equal(pdf.headers.get('content-type'), 'application/pdf')
  assert.match(await pdf.text(), /\/Count 2/)
  const [, , word, plain, slides, book] = mail.messages[0].attachments
  for (const attachment of [word, slides, book]) {
    const doc = await fetch(origin + attachment.downloadPath, { headers })
    assert.equal(doc.headers.get('content-type'), attachment.contentType)
    assert.equal((await doc.arrayBuffer()).byteLength, attachment.sizeBytes)
  }
  assert.match(await (await fetch(origin + plain.downloadPath, { headers })).text(), /colour proof/)
  const dev = '/api/v1/executors/dev/work'
  const completed = (await read(dev + '?view=done')).items[0]
  assert.equal((await read(dev + '/' + completed.taskId)).title, completed.title)
  const current = (await read(dev + '?view=open')).items
  assert.deepEqual(current.map(item => item.stage), ['working', 'needs_you'])
  for (const item of current) {
    assert.notEqual(item.taskId, completed.taskId)
    assert.equal((await read(dev + '/' + item.taskId)).key, item.key)
  }
  assert.deepEqual(await read('/api/v1/executors/dev/features'), { otherSessions: false })
  assert.deepEqual(await read('/api/v1/executors/dev/machines/t3-sessions'), [])
  const week = await read('/api/v1/comms/calendar/team-week?from=2026-11-02&to=2026-11-09')
  const directory = await read('/api/v1/comms/calendars')
  assert.equal(directory.accounts[0].account, 'alex@studio.invalid')
  assert.deepEqual(week.calendars.map(calendar => ({ ...calendar, events: [] })), directory.calendars)
  const holidays = week.calendars.find(calendar => calendar.name === 'Studio holidays')
  assert.equal(holidays.canChange, false)
  assert.deepEqual(holidays.events, [])
  const personal = week.calendars.find(calendar => calendar.kind === 'person')
  assert.equal(personal.mine, true)
  assert.equal(week.people.length, 2)
  assert.ok(week.people[1].userId)
  assert.equal(week.roster[1].displayName, 'Sofia Rossi')
  assert.equal(week.people[1].displayName, week.roster[1].displayName)
  assert.equal(week.people[1].events[0].title, undefined)
  const [self, colleague] = week.people
  const filteredWeek = await read('/api/v1/comms/calendar/team-week?from=2026-11-02&to=2026-11-09&people=' + self.userId)
  assert.deepEqual(filteredWeek.people.map(person => person.userId), [self.userId])
  const review = filteredWeek.calendars.find(calendar => calendar.name === 'Studio reviews').events[0]
  assert.deepEqual(review.attendees, [colleague.userId])
  assert.equal(week.people.find(person => person.self).userId, self.userId)
  await fetch(origin + '/__clients-fixture', { method: 'POST', headers: { 'x-clients-fixture': 'lose-meeting-receipt' } })
  const meeting = { title: 'Review paper', start: '2026-11-05T12:00:00Z', end: '2026-11-05T13:00:00Z', guests: [] }
  assert.equal((await fetch(origin + '/api/v1/comms/calendar/meetings', {
    method: 'POST', headers, body: JSON.stringify(meeting),
  })).status, 502)
  const after = await read('/api/v1/comms/calendar/team-week?from=2026-11-05&to=2026-11-06')
  assert.equal(after.people[0].events.filter(event => event.title === meeting.title).length, 1)
  const form = (await read('/api/v1/comms/contact-forms')).forms[0]
  assert.equal(form.counts.unread, 1)
  const submissions = '/api/v1/comms/contact-forms/' + form.id + '/submissions'
  const receipt = origin + submissions + '/' + (await read(submissions)).submissions[0].id
  const mark = () => fetch(receipt, { method: 'PATCH', headers, body: JSON.stringify({ read: true }) })
  assert.equal((await mark()).status, 503)
  assert.equal((await read('/api/v1/comms/contact-forms')).forms[0].counts.unread, 1)
  assert.equal((await mark()).status, 200)
  assert.equal((await read('/api/v1/comms/contact-forms')).forms[0].counts.unread, 0)
  assert.ok((await read(submissions)).submissions[0].readAt)
})

test('Android fixture covers scheduled hours, sharing, reaction toggles and Mail recovery', async t => {
  const origin = await startFixture(t, { ANDROID_CHANNELS_FIXTURE: '1', ANDROID_WORK_FIXTURE: '1' })
  const headers = { authorization: 'Bearer connected-mail-e2e-token', 'content-type': 'application/json' }
  const read = async path => (await (await fetch(origin + '/api/v1/' + path, { headers })).json()).data
  const machine = async () => (await read('executors/dev/machines')).machines[0]
  const { id, settings: { sessions } } = await machine()
  assert.equal(sessions.hours.hours.timeZone, 'Europe/London')
  sessions.hours.hours.timeZone = 'America/New_York'
  const save = await fetch(origin + '/api/v1/executors/' + id + '/dev-settings', {
    method: 'PUT', headers, body: JSON.stringify({ sessions }),
  })
  assert.equal(save.status, 200)
  assert.deepEqual((await machine()).settings.sessions, sessions)
  const widget = (await read('comms/endpoints')).endpoints.find(row => row.provider === 'web')
  assert.ok(widget.canManage)
  assert.equal((await read('comms/website-chat/' + widget.id)).key, 'studio-chat')
  const form = (await read('comms/newsletter/forms')).forms[0]
  assert.equal((await read('comms/newsletter/forms/' + form.id)).title, 'Subscribe to Studio news')
  await checkRecovery(origin)
})

test('only the first native directory read waits while the socket remains active', async t => {
  const origin = await startFixture(t, { ANDROID_CHANNELS_FIXTURE: '1', ANDROID_DIRECTORY_DELAY_MS: '30' })
  const directory = () => new Promise((resolve, reject) => {
    get(origin + '/api/v1/messaging/channels', { headers: { authorization: 'Bearer connected-mail-e2e-token' } },
      response => {
        let body = ''
        response.setEncoding('utf8')
        response.on('data', chunk => { body += chunk })
        response.on('error', reject)
        response.on('end', () => resolve(body))
      }).on('error', reject)
  })
  const first = await directory()
  assert.ok(first.startsWith(' '))
  assert.deepEqual(JSON.parse(first).data.map(row => row.id), JSON.parse(await directory()).data.map(row => row.id))
  const state = await (await fetch(origin + '/__tablet-state')).json()
  assert.deepEqual(state.launchEvents.map(row => row.event), ['directory', 'directory-resumed', 'directory'])
})

test('a visible Dev shortcut can lose access at native refresh', { timeout: 30000 }, async t => {
  const origin = await startFixture(t, {
    ANDROID_CHANNELS_FIXTURE: '1', ANDROID_WORK_FIXTURE: '1', ANDROID_RESUME_FIXTURE: 'no-dev',
  })
  const response = await renewAfter(origin, await signInWithCode(origin))
  const { me } = (await response.json()).data
  assert.ok(me.user.preferences.navigationSections[me.context.teamId].includes('dev'))
  assert.ok(!me.context.allowedSections.includes('dev'))
})

test('a sheet and paged mailbox can renew refused credentials', async t => {
  const origin = await startFixture(t, {
    ANDROID_CHANNELS_FIXTURE: '1', ANDROID_WORK_FIXTURE: '1', ANDROID_RESUME_FIXTURE: 'expire-sheet',
  })
  const renew = previous => renewAfter(origin, previous)
  const session = await renew(await signInWithCode(origin))
  const projects = () => nativeStatus(origin + '/api/v1/tasks/projects', {
    authorization: 'Bearer connected-mail-e2e-token',
  })
  assert.equal(await projects(), 200)
  assert.equal((await fetch(origin + '/__android-expire', {
    method: 'POST', headers: { 'x-android-fixture': 'expire-sheet' },
  })).status, 204)
  assert.equal(await projects(), 401)
  const renewed = await renew(session)
  assert.equal(renewed.status, 200)
  assert.equal(await projects(), 200)
  const accounts = () => nativeStatus(origin + '/api/v1/comms/mail/accounts', {
    authorization: 'Bearer connected-mail-e2e-token',
  })
  assert.equal((await fetch(origin + '/__android-expire', {
    method: 'POST', headers: { 'x-android-fixture': 'expire-mail' },
  })).status, 204)
  assert.equal(await projects(), 200)
  assert.equal(await accounts(), 401)
  const afterMail = await renew(renewed)
  assert.equal(afterMail.status, 200)
  assert.equal(await accounts(), 200)
  const headers = { authorization: 'Bearer connected-mail-e2e-token' }
  const inbox = origin + '/api/v1/comms/conversations'
  const queue = await fetch(origin + '/api/v1/comms/overview/queue', { headers })
  const target = (await queue.json()).data.rows[0]
  assert.ok(target)
  const reader = () => nativeStatus(inbox + '/' + target.id, headers)
  assert.equal((await fetch(origin + '/__android-expire', {
    method: 'POST', headers: { 'x-android-fixture': 'expire-inbox' },
  })).status, 204)
  assert.equal(await accounts(), 200)
  assert.equal(await reader(), 401)
  assert.equal((await renew(afterMail)).status, 200)
  assert.equal(await reader(), 200)
  const state = await (await fetch(origin + '/__tablet-state')).json()
  assert.equal(state.rotation, 4)
  assert.deepEqual(state.launchEvents.slice(-2).map(row => row.event), ['reader-revalidating', 'reader-resumed'])
})

test('the signed-in Clients fixture answers as one person of one team', { timeout: 30000 }, async t => {
  const origin = await startFixture(t)
  const authorization = 'Bearer ' + (await (await signInWithCode(origin)).json()).data.token
  const read = async path => {
    const result = await fetch(origin + path, { headers: { authorization } })
    assert.equal(result.status, 200, path)
    return (await result.json()).data
  }
  const control = async action => {
    const response = await fetch(origin + '/__clients-fixture', { method: 'POST', headers: { 'x-clients-fixture': action } })
    assert.equal(response.status, 200, action)
    return response.json()
  }
  assert.equal((await fetch(origin + '/api/auth/me')).status, 401)
  const me = await read('/api/auth/me')
  await t.test('serves the Inbox portrait once and keeps accepting requests', async () => {
    const picture = await fetch(origin + CUSTOMER_PICTURE_URL)
    assert.equal(picture.status, 200)
    assert.equal(picture.headers.get('content-type'), 'image/jpeg')
    const bytes = Buffer.from(await picture.arrayBuffer())
    assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xd8])
    assert.equal((await read('/api/auth/me')).context.teamId, me.context.teamId)
  })
  assert.equal(me.memberships[0].projects[0].teams[0].teamId, me.context.teamId)
  assert.ok(me.user.preferences.navigationSections[me.context.teamId].includes('comms'))
  const { marker } = await control('reset')
  await t.test('a Dashboard retry recovers exactly one team-scoped queue failure', async () => {
    const queue = origin + '/api/v1/comms/overview/queue?tab=open&teamId=' + me.context.teamId
    assert.equal((await control('fail-next-dashboard-queue')).dashboardQueueReads, 0)
    assert.equal(await nativeStatus(queue, {}), 401)
    assert.equal(await nativeStatus(queue, { authorization }), 503)
    assert.equal(await nativeStatus(queue, { authorization }), 200)
    const state = await (await fetch(origin + '/__clients-fixture')).json()
    assert.equal(state.dashboardQueueReads, 2)
    assert.ok(state.reads.includes('/api/v1/comms/overview/queue?tab=open&teamId=' + me.context.teamId))
  })
  const queue = await read('/api/v1/comms/overview/queue')
  const inbox = await read('/api/v1/comms/conversations')
  assert.ok(inbox.conversations.some(row => row.id === queue.rows[0].id))
  const path = '/api/v1/comms/conversations/' + queue.rows[0].id
  await control('lose-note-receipt')
  const key = crypto.randomUUID()
  const addNote = body => fetch(origin + path + '/notes', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization }, body: JSON.stringify({ body, idempotencyKey: key }),
  })
  assert.equal((await addNote('Internal')).status, 502)
  assert.equal((await addNote('Internal')).status, 200)
  assert.equal((await addNote('Changed')).status, 409)
  const reader = await read(path)
  assert.equal(reader.messages.filter(row => row.body === 'Internal').length, 1)
  const latest = reader.messages.find(row => row.body === 'Fixture receipt ' + marker)
  const reply = { expectedRevision: reader.conversation.revision, expectedSendFenceRevision: reader.conversation.sendFenceRevision,
    streamId: latest.streamId, inReplyToMessageId: latest.id, body: 'Fixture reply ' + marker, idempotencyKey: crypto.randomUUID() }
  const send = (input, headers = { authorization }) => fetch(origin + path + '/replies', {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(input),
  })
  assert.equal((await send(reply, {})).status, 401)
  assert.equal((await send({ ...reply, expectedRevision: 99 })).status, 409)
  assert.equal((await send(reply)).status, 200)
  assert.equal((await read(path)).messages.filter(row => row.body === reply.body).length, 1)
  assert.equal((await send(reply)).status, 409)
  assert.equal((await control('deny-forms')).replies, 1)
  assert.equal((await fetch(origin + '/api/v1/comms/contact-forms', { headers: { authorization } })).status, 403)
  await control('allow-forms')
  assert.equal((await read('/api/v1/comms/contact-forms')).forms[0].name, 'Studio enquiries')
  assert.equal((await read('/api/v1/comms/contacts')).rows[0].record.displayName, 'Casey Morgan')
  assert.equal((await read('/api/v1/comms/calendar/team-week?from=2026-11-02&to=2026-11-09')).people[0].userId, me.user.id)
  assert.equal((await read('/api/v1/comms/newsletter/settings')).postalAddress, 'Studio House')
  assert.deepEqual((await read('/api/v1/comms/newsletter/forms/properties')).properties, [])
  assert.equal((await read('/api/v1/comms/outbox/lifecycle')).stages[1].label, 'Waiting for a reply')
  const mailAccounts = await read('/api/v1/comms/mail/accounts')
  assert.deepEqual(mailAccounts.map(account => account.id), Object.values(mailAccountIds))
  assert.equal((await read(`/api/v1/comms/mail/accounts/gmail/${mailAccountIds.gmail}/threads`)).items[0].subject, 'Launch checklist')
  const http = { read, control, state: async () => (await fetch(origin + '/__clients-fixture')).json(),
    request: (path, method = 'GET', body) => fetch(origin + path, {
      method, headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify(body),
    }) }
  await t.test('a directory record uses its team CRM and keeps consent separate from a bounced address', async () => {
    const { key } = (await read('/api/v1/comms/contacts')).rows[0].record
    const authority = (await read('/api/v1/comms/crm-authorities')).authorities[0]
    assert.equal(key.teamId, authority.externalTeamId)
    assert.equal(key.provider, authority.provider)
    const path = '/api/v1/comms/newsletter/records/' + key.recordId
    const before = await read(path)
    assert.equal(before.consent.state, 'not_confirmed')
    assert.equal((await http.request(path + '/consent', 'PUT', { state: 'confirmed' })).status, 400)
    assert.equal((await http.request(path + '/consent', 'PUT', { state: 'confirmed', reason: 'Signup card' })).status, 200)
    assert.equal((await read(path)).consent.state, 'confirmed')
    assert.deepEqual((await read(path)).skipped, before.skipped)
    const removal = '/api/v1/comms/newsletter/suppressions/' + before.skipped[0].id
    assert.equal((await http.request(removal, 'DELETE', { delete: true })).status, 204)
    assert.deepEqual((await read(path)).skipped, [])
  })
  await t.test('folder-scoped read receipt, reply address and attachment bytes', () => checkMailbox(http))
  await t.test('CRM search cursor and related contact stay scoped to the chosen location', () => checkDirectory(http, me.context.teamId))
  await t.test('stale Outbox edit requires reapplying against the new revision', () => checkOutbox(http))
  await t.test('read-only account opens its scoped activity and reply transcript', () => checkActivity(http))
  await t.test('linked task creation and schedule history stay with the selected record', () => checkRecordTask(http, me.context.teamId, me.user.id))
  await t.test('newsletter draft accepts only current-revision content', () => checkNewsletterDraft(http))
  await t.test('first email status recovers only the original payload and key after sender revocation', () => checkFirstEmail(http))
})

test('a sender lists the emails of a customer beside what their agent wrote', async t => {
  const origin = await startFixture(t, { CLIENTS_SENDER_FIXTURE: '1' })
  const headers = { authorization: 'Bearer connected-mail-e2e-token', 'content-type': 'application/json' }
  const read = async (path, options) => {
    const response = await fetch(origin + path, { headers, ...options })
    assert.equal(response.status, 200)
    return (await response.json()).data
  }
  const conversations = '/api/v1/comms/conversations'
  const row = (await read(conversations + '?groupBy=sender')).conversations.find(entry => entry.senderIdentityId)
  const sender = await read(`${conversations}/${row.id}/sender?identityId=${row.senderIdentityId}`)
  assert.equal(sender.identityId, row.senderIdentityId)
  assert.ok(sender.messages.some(message => message.conversationId === row.id && message.kind === 'inbound'))
  assert.equal(sender.messages.filter(message => !sender.sources.some(source => source.id === message.conversationId)).length, 1)
  const messages = await read(`/api/v1/messaging/threads/${sender.activities[0].threadId}/messages`)
  const approval = messages.map(message => message.metadata.approvalGate).find(Boolean)
  const card = messages.map(message => message.metadata.agentCard).find(Boolean)
  const gate = '/api/v1/workflows/approvals/' + approval.approvalId
  assert.equal((await read(gate)).status, 'pending')
  await read(gate + '/resolve', { method: 'POST', body: JSON.stringify({ resolution: 'approved' }) })
  assert.equal((await read(gate)).status, 'approved')
  assert.equal((await read('/api/v1/agents/agent-cards/' + card.cardId)).status, 'open')
})

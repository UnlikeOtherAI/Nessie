import assert from 'node:assert/strict'
import { draftId } from '../android-pages/mail-recovery.mjs'
import { mailAccountIds } from './journeys.mjs'

export async function checkRecovery(origin) {
  const headers = { authorization: 'Bearer connected-mail-e2e-token', 'content-type': 'application/json' }
  const control = action => fetch(origin + '/__clients-fixture', {
    method: 'POST', headers: { 'x-clients-fixture': action },
  })
  const mail = origin + '/api/v1/comms/mail'
  const account = mail + '/accounts/gmail/' + mailAccountIds.gmail
  const draft = account + '/drafts/' + draftId
  const status = mail + '/send-actions/' + draftId
  const read = async path => (await (await fetch(path, { headers })).json()).data
  const write = (path, body, method = 'POST') => fetch(path, { method, headers, body: JSON.stringify(body) })
  const dev = origin + '/api/v1/executors/dev'
  const waiting = (await read(dev + '/work?view=open')).items.find(item => item.stage === 'needs_you')
  const [reviewer] = (await read(dev + '/work/' + waiting.taskId)).sessions
  const { session, entries, olderCursor } = await read(dev + '/sessions/' + reviewer.id + '/log')
  assert.deepEqual(entries.map(item => item.tool.status), ['succeeded', 'failed'])
  assert.match(entries[0].tool.output, /Cover +10/)
  assert.equal(session.waiting.kind, 'approval')
  assert.equal(session.role, 'reviewer')
  assert.equal(olderCursor, 'first')
  const oldest = await read(dev + '/sessions/' + reviewer.id + '/log?before=' + olderCursor)
  assert.equal(oldest.olderCursor, null)
  assert.equal(oldest.entries[0].text, 'Preparing paper')

  const week = await read(origin + '/api/v1/comms/calendar/team-week?from=2026-11-02&to=2026-11-09')
  const event = week.calendars.find(row => row.kind === 'person').events[0]
  assert.equal(event.title, 'Check ink samples')
  assert.equal(week.people.find(person => person.self).events.some(row => row.id === event.id), false)

  assert.equal((await read(draft)).action.state, 'draft')
  assert.equal((await read(draft)).editable, true)
  await control('mail-draft-html')
  assert.equal((await read(draft)).editable, false)
  await control('mail-draft-attachment')
  assert.equal((await read(draft)).attachments[0].fingerprint, undefined)
  await control('mail-restore')
  await control('mail-patch-uncertain')
  assert.equal((await write(draft, { body: 'Unconfirmed' }, 'PATCH')).status, 409)
  assert.equal((await read(status)).state, 'update_unknown')
  await control('mail-draft-discarded')
  assert.equal((await read(status)).state, 'discarded')
  const discarded = await fetch(draft, { headers })
  assert.equal(discarded.status, 502)
  assert.equal((await discarded.json()).error.code, 'PROVIDER_FAILED')
  await control('mail-draft-gone')
  assert.equal((await fetch(draft, { headers })).status, 404)
  await control('mail-restore')
  await control('mail-draft-uncertain')
  assert.equal((await read(status)).state, 'update_unknown')
  assert.equal((await read(draft)).action.state, 'update_unknown')
  await control('mail-restore')
  await control('mail-draft-gone')
  assert.equal((await fetch(draft, { headers })).status, 404)
  await control('mail-draft-offline')
  assert.equal((await fetch(draft, { headers })).status, 503)
  await control('mail-source-gone')
  assert.equal((await fetch(account + '/threads/thread-1', { headers })).status, 404)
  await control('mail-restore')
  const saved = await (await write(draft, { body: 'My changes' }, 'PATCH')).json()
  assert.equal((await read(draft)).body, 'My changes')
  assert.equal((await write(account + '/send', { draftId, expectedFingerprint: saved.data.contentFingerprint })).status, 502)
  assert.equal((await read(status)).state, 'held')
  assert.equal((await fetch(draft, { headers })).status, 404)
  assert.equal((await write(status + '/undo', {})).status, 200)
  assert.equal((await read(status)).state, 'undone')
  assert.equal((await (await fetch(origin + '/__clients-fixture')).json()).mailDraft.submissions, 1)
  const { recovery } = await (await control('android-recovery')).json()
  const voice = origin + '/api/v1/messaging/voice'
  assert.equal((await read(voice + '/capability')).available, true)
  const card = await read(origin + '/api/v1/agents/agent-cards/' + recovery.proposal)
  assert.equal(card.actions[0].href, '/channels/inbox/mail/mailbox/' + mailAccountIds.operations + '/compose?folder=INBOX')
  assert.deepEqual(card.resolution.values, {
    to: 'proofs@example.invalid', subject: 'Proposed proof', body: 'Please check the trim.',
  })
  assert.equal(card.mailCompose.accountId, mailAccountIds.operations)
  const signature = origin + '/api/v1/comms/email-signature'
  const proofSignature = (await read(signature + '/catalog')).templates[1]
  assert.equal((await write(signature + '/choice', { signatureId: proofSignature.id }, 'PUT')).status, 200)
  assert.equal((await read(signature + '/catalog')).signatureId, proofSignature.id)
  const speech = await write(voice + '/transcriptions', { audioBase64: 'AAA=', idempotencyKey: draftId, locale: 'en' })
  assert.equal((await speech.json()).data.transcript, 'Check the paper weight')
  const [room] = await read(origin + '/api/v1/messaging/channels')
  const path = origin + '/api/v1/messaging/threads/' + room.defaultThreadId + '/messages'
  const [message] = await read(path)
  const toggle = () => write(path + '/' + message.id + '/reactions', { emoji: '🎨' })
  assert.equal((await toggle()).status, 200)
  assert.equal((await read(path))[0].reactions[0].emoji, '🎨')
  await toggle()
  assert.deepEqual((await read(path))[0].reactions, [])

  const smtp = mail + '/accounts/mailbox/' + mailAccountIds.operations
  const refused = await write(smtp + '/send', { idempotencyKey: recovery.action })
  assert.equal(refused.status, 409)
  const failure = (await refused.json()).error
  assert.equal(failure.code, 'DELIVERY_UNKNOWN')
  const receipt = await read(mail + '/send-actions/' + failure.details.actionId)
  assert.equal(receipt.connectionId, mailAccountIds.operations)
  assert.equal(receipt.state, 'delivery_unknown')

  const conversation = origin + '/api/v1/comms/conversations/' + recovery.conversation
  const fetchState = async () => (await read(conversation)).messages
    .find(item => item.id === recovery.inbound).attachments[0].fetch
  assert.equal(await fetchState(), 'failed')
  await write(origin + '/api/v1/comms/messages/' + recovery.inbound + '/attachments/retry', {})
  assert.equal(await fetchState(), 'pending')

  const agent = origin + '/api/v1/agents/' + recovery.agent
  const { questions } = await read(agent + '/conversation-suggestions?channelId=' + recovery.dm)
  const start = { message: questions[0], channelId: recovery.dm, clientMessageId: recovery.action }
  assert.deepEqual(await read(agent + '/conversation-summaries'), [])
  for (let n = 0; n < 2; n++) {
    const result = await (await write(agent + '/conversations', start)).json()
    assert.equal(result.data.conversation.id, recovery.thread)
  }
  const [latest] = await read(agent + '/conversation-summaries?channelId=' + recovery.dm + '&limit=15')
  assert.equal(latest.id, recovery.thread)
  assert.equal(latest.agentId, recovery.agent)
  assert.equal(latest.isGeneral, false)
  const preference = origin + '/api/v1/agents/channels/' + recovery.dm + '/conversation-start'
  await write(preference, { startWithLatestConversation: true }, 'PATCH')
  const directory = await read(origin + '/api/v1/messaging/channels')
  assert.equal(directory.find(item => item.id === recovery.dm).startWithLatestConversation, true)
}

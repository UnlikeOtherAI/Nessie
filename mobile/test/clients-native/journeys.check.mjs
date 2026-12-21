import { mailAccountIds } from './journeys.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export async function checkFirstEmail({ read, request, control, state }) {
  const send = body => request('/api/v1/comms/email/conversations', 'POST', body)
  const { marker } = await state()
  assert.equal((await send({})).status, 403)
  await control('arm-first-email-' + marker)
  const endpoint = (await read('/api/v1/comms/endpoints')).endpoints.find(row => row.id === marker)
  assert.equal(endpoint.address, 'proof-' + marker + '@example.invalid')
  const message = { endpointId: endpoint.id, to: 'proof@recipient.invalid', subject: 'Studio proof',
    body: 'Fixture first email ' + marker, attachmentIds: [], idempotencyKey: randomUUID() }
  assert.equal((await send({ ...message, body: 'Without fixture marker' })).status, 409)
  const lost = await send(message)
  assert.equal(lost.status, 503)
  const lostBody = await lost.json()
  assert.equal(lostBody.error.code, 'DELIVERY_UNKNOWN')
  assert.equal(lostBody.data, undefined)
  assert.equal((await send(message)).status, 404)
  await control('restore-first-email-' + marker)
  for (const changed of [{ idempotencyKey: randomUUID() }, { subject: 'Another proof' }]) {
    assert.equal((await send({ ...message, ...changed })).status, 409)
  }
  const recovered = await send(message)
  assert.equal(recovered.status, 200)
  const { data } = await recovered.json()
  assert.equal(data.deliveryState, 'sent')
  assert.ok(data.messageId && data.conversationId)
  assert.deepEqual((await state()).firstEmail, {
    attempts: 3, refused: 1, mismatches: 3, originalKey: message.idempotencyKey,
  })
}

export async function checkMailbox({ read, request, state }) {
  const mailbox = `/api/v1/comms/mail/accounts/mailbox/${mailAccountIds.operations}`
  const folders = await read(mailbox + '/folders')
  const folder = folders.folders.find(row => row.name === 'Studio reviews').id
  const query = '?folder=' + encodeURIComponent(folder)
  assert.ok(!(await read(mailbox + '/threads')).items.some(row => row.subject === 'November colour proof'))
  const listing = await read(mailbox + '/threads' + query)
  const thread = mailbox + '/threads/' + listing.items[0].id
  assert.equal(listing.items[0].unread, true)
  assert.equal((await request(thread)).status, 404)
  const message = (await read(thread + query)).messages[0]
  assert.equal(message.replyTo, 'proofs@example.test')
  assert.equal(message.subject, 'November colour proof')
  const attachment = message.attachments[0]
  assert.equal((await request(attachment.downloadPath.split('?')[0])).status, 404)
  const preview = await request(attachment.downloadPath)
  assert.equal(preview.headers.get('content-type'), 'text/plain')
  const bytes = await preview.arrayBuffer()
  assert.equal(bytes.byteLength, attachment.sizeBytes)
  assert.equal(new TextDecoder().decode(bytes), 'The studio approved the printed proof.')
  const mark = ids => request(thread + '/read', 'POST', { folder, messageIds: ids })
  assert.equal((await mark(['another-message'])).status, 400)
  assert.equal((await mark([message.id])).status, 200)
  assert.equal((await read(mailbox + '/threads' + query)).items[0].unread, false)
  assert.equal((await state()).previews, 1)
  assert.equal((await request(mailbox + '/send', 'POST', {})).status, 403)
}

export async function checkDirectory({ read, request }, teamId) {
  const endpoint = '/api/v1/comms/crm-records/objects'
  const directory = endpoint + '?teamId=' + teamId + '&role=location&limit=25&query=Q'
  const first = await read(directory)
  assert.equal(first.records.length, 25)
  assert.equal(first.records[0].displayName, 'Quay studio 01')
  const cursor = '&cursor=' + encodeURIComponent(first.nextCursor)
  assert.equal((await request(directory.replace('query=Q', 'query=Inland') + cursor)).status, 400)
  const second = await read(directory + cursor)
  assert.deepEqual(second.records.map(row => row.displayName), ['Quay studio 26'])
  assert.equal(second.nextCursor, null)
  const row = second.records[0]
  const record = await read(endpoint + '/' + row.provider + '/' + teamId + '/objects/' + row.objectId + '/records/' + row.id)
  assert.equal(record.record.id, row.id)
  assert.equal(record.schema.objectId, row.objectId)
  const links = await read('/api/v1/comms/contact-assignments?' + new URLSearchParams({
    teamId, provider: row.provider, kind: 'location', objectId: row.objectId, recordId: row.id,
  }))
  const person = (await read('/api/v1/comms/contacts/' + links.identities[0].contactId)).contact
  assert.equal(person.label, 'Casey Morgan')
  assert.equal(person.identities[0].assignment.recordId, row.id)
  assert.deepEqual((await read(directory + cursor)).records, second.records)
  const pick = endpoint + '?' + new URLSearchParams({ teamId, objectId: row.objectId, limit: 10, query: 'Quay' })
  const matches = await read(pick)
  assert.equal(matches.records.length, 10)
  const more = await read(pick + '&cursor=' + encodeURIComponent(matches.nextCursor))
  assert.equal(more.records[0].displayName, 'Quay studio 11')
  const personPath = '/api/v1/comms/contacts/' + person.id
  const assign = personPath + '/identities/' + person.identities[0].id + '/assignment'
  const target = recordId => ({ kind: 'location', provider: row.provider, objectId: row.objectId, recordId })
  const input = { requestId: '07777777-7777-4777-8777-777777777777', expectedRevision: person.revision,
    expectedTarget: target(row.id), target: target(more.records[0].id) }
  assert.equal((await request(assign, 'PUT', input)).status, 200)
  assert.equal((await request(assign, 'PUT', input)).status, 200)
  assert.equal((await request(assign, 'PUT', { ...input, target: null })).status, 409)
  assert.equal((await read(personPath)).contact.identities[0].assignment.label, 'Quay studio 11')
}

export async function checkOutbox({ read, request, control, state }) {
  const list = '/api/v1/comms/outbox/items'
  assert.equal((await read('/api/v1/comms/outbox/summary')).counts.to_review, 1)
  assert.deepEqual((await read(list + '?view=sent')).items, [])
  const item = (await read(list + '?view=to_review')).items[0]
  const path = list + '/' + item.id
  const original = await read(path)
  const editSession = randomUUID()
  const message = { body: original.message.body + ' Follow up.' }
  const patch = revision => request(path, 'PATCH', { expectedRevision: revision, message,
    editSession, idempotencyKey: randomUUID() })
  await control('advance-outbox')
  assert.equal((await patch(original.revision)).status, 409)
  const concurrent = await read(path)
  assert.equal(concurrent.message.body, 'The artwork changed.')
  assert.equal(concurrent.revision, original.revision + 1)
  assert.equal((await patch(concurrent.revision)).status, 200)
  const saved = await read(path)
  assert.deepEqual(saved.message, message)
  assert.equal(saved.revision, concurrent.revision + 1)
  assert.equal((await state()).staleWrites, 1)
  await control('lose-outbox-receipt')
  message.body += ' Confirm the colour.'
  assert.equal((await patch(saved.revision)).status, 503)
  const reconciled = await read(path)
  assert.deepEqual(reconciled.message, message)
  assert.equal(reconciled.revision, saved.revision + 1)
  await control('race-outbox-patch')
  assert.equal((await read(path)).canSend, true)
  message.body += ' Use blue.'
  assert.equal((await patch(reconciled.revision)).status, 200)
  const replaced = await read(path)
  assert.equal(replaced.revision, reconciled.revision + 2)
  assert.equal(replaced.message.body, 'The artwork changed.')
  assert.equal((await state()).dispatchAttempts, 0)
  assert.equal((await request(path + '/send', 'POST', {})).status, 403)
  assert.equal((await state()).dispatchAttempts, 1)
}

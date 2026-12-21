import assert from 'node:assert/strict'

export async function checkActivity({ read, request }) {
  const account = (await read('/api/v1/comms/endpoints')).endpoints.find(row => row.label === 'Studio archive')
  assert.ok(account.canRead && !account.canReply && !account.canManage && !account.canDisconnect)
  assert.deepEqual((await read('/api/v1/comms/conversations?endpoint=' + account.id)).conversations, [])
  const path = '/api/v1/comms/endpoints/' + account.id
  assert.equal((await request(path + '/disconnect', 'POST', { confirm: true })).status, 403)
  const history = await (await request(path + '/activity/threads')).json()
  assert.equal(history.meta.total, 1)
  const thread = history.data.threads[0]
  assert.equal((await request(path + '/activity?thread=' + account.id)).status, 404)
  const room = await read(path + '/activity?thread=' + thread.id)
  assert.equal(room.channel.viewerCanPost, false)
  assert.equal(room.channel.clientsEndpointId, account.id)
  const messages = '/api/v1/messaging/threads/' + room.threadId + '/messages'
  const [root] = await read(messages)
  assert.equal(root.replyCount, 1)
  assert.equal((await read(messages + '/' + root.id)).message.content, root.content)
  const [reply] = await read(messages + '?rootMessageId=' + root.id)
  assert.equal(reply.rootMessageId, root.id)
  assert.equal((await request(messages, 'POST', { content: 'Unauthorized' })).status, 403)
}

export async function checkRecordTask({ read, request }, teamId, userId) {
  const tasks = '/api/v1/comms/tasks'
  const [location] = (await read('/api/v1/comms/crm-records/objects?role=location&teamId=' + teamId + '&query=Inland')).records
  const { provider, objectId, id: recordId } = location
  const ref = { provider, teamId, objectId, recordId }
  const input = { clientReference: ref, assigneeUserId: userId, title: 'Approve the colours',
    dueDate: '2026-12-09T12:30:00Z', remindAt: '2026-12-09T12:30:00Z' }
  assert.equal((await read(tasks + '/people'))[0].id, userId)
  assert.equal((await request(tasks, 'POST', { ...input, clientReference: { ...ref, teamId: userId } })).status, 404)
  const created = await (await request(tasks, 'POST', input)).json()
  const item = created.data
  assert.deepEqual(item.task.clientReference, ref)
  assert.equal(item.clientLabel, 'Inland studio')
  const linked = tasks + '?' + new URLSearchParams({ provider, objectId, recordId, state: 'open', assignee: 'all' })
  assert.equal((await read(linked)).items[0].task.id, item.task.id)
  assert.deepEqual((await read(linked.replace('inland', 'quay-26'))).items, [])
  const path = tasks + '/' + item.task.id
  const change = { action: 'reschedule', dueDate: '2026-12-10T12:30:00Z', remindAt: null, reason: 'Printed proof received' }
  assert.equal((await request(path, 'POST', change)).status, 200)
  const saved = await read(path)
  assert.equal(saved.task.remindAt, null)
  assert.deepEqual(saved.history.at(-1).payload, { from: { dueDate: input.dueDate, remindAt: input.remindAt },
    to: { dueDate: change.dueDate, remindAt: null }, reason: change.reason })
}

export async function checkNewsletterDraft({ read, request }) {
  const campaigns = '/api/v1/comms/newsletter/campaigns'
  const [summary] = (await read(campaigns)).campaigns
  const path = campaigns + '/' + summary.id
  const draft = await read(path)
  assert.equal(draft.status, 'draft')
  assert.equal(draft.sender, null)
  const content = draft.content
  content.content[0].props.text = 'Studio proofs approved'
  const html = '<p style="text-align:center"><a href="https://example.org"><strong>Review</strong></a> proofs</p>'
  content.content[1].props.html = html
  const edit = { baseRevision: draft.contentRevision, content }
  const written = await request(path + '/content', 'PUT', edit)
  assert.equal(written.status, 200)
  assert.equal((await written.json()).data.contentRevision, draft.contentRevision + 1)
  assert.equal((await request(path + '/content', 'PUT', edit)).status, 409)
  const [heading, paragraph] = (await read(path)).content.content
  assert.equal(heading.props.text, 'Studio proofs approved')
  assert.equal(paragraph.props.html, html)
  assert.equal((await request(path, 'PATCH', { subject: 'Ready to print' })).status, 200)
  assert.equal((await request(path, 'PATCH', { previewText: 'First edition' })).status, 200)
  assert.equal((await request(path, 'PATCH', { status: 'sent' })).status, 400)
  const reopened = await read(path)
  assert.equal(reopened.subject, 'Ready to print')
  assert.equal(reopened.previewText, 'First edition')
  assert.equal(reopened.contentRevision, draft.contentRevision + 1)
  assert.equal(reopened.content.content[1].props.html, html)
  assert.equal((await request(path + '/send', 'POST', {})).status, 403)
}

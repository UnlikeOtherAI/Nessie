import { createProfileFixture } from '../../../admin/e2e/crm-records/profile-fixture.mjs'
import { accountActivity } from './account-activity.mjs'
import { createNewsletterDraft } from './newsletter-draft.mjs'
import { createRecordTask } from './record-task.mjs'

const dated = '2026-11-04T10:30:00.000Z'
const folder = 'Studio reviews'
// ConnectedMailAccountIdSchema uses the UUID primary key of the connection.
export const mailAccountIds = {
  gmail: '10000000-0000-4000-8000-000000000001',
  operations: '10000000-0000-4000-8000-000000000002',
  finance: '10000000-0000-4000-8000-000000000003',
}
const mail = `/api/v1/comms/mail/accounts/mailbox/${mailAccountIds.operations}`
const thread = mail + '/threads/studio-proof'
const attachment = thread + '/messages/studio-message/attachments/0'
const bytes = 'The studio approved the printed proof.'
const outbox = '/api/v1/comms/outbox/items'
const draftID = 'a0000000-0000-4000-8000-000000000001'

export function createClientJourneys() {
  const base = createProfileFixture('hubspot', { mailAccountIds })
  const recordTask = createRecordTask(base)
  const newsletter = createNewsletterDraft()
  base.add('location', 'inland', { name: 'Inland studio' })
  for (let i = 1; i <= 26; i++) {
    base.add('location', 'quay-' + i, { name: 'Quay studio ' + String(i).padStart(2, '0') })
  }
  let assignment = { provider: 'hubspot', kind: 'location', objectId: base.objects.location,
    recordId: 'quay-26', status: 'ready', label: 'Quay studio 26' }
  let assignmentRevision
  const receipts = new Map()
  let markedRead = false
  let previews = 0
  let staleWrites = 0
  let loseEditReceipt = false
  let concurrentEdit = false
  let dispatchAttempts = 0
  let item = { id: draftID, requestId: null, requestTitle: null, endpointId: base.ids.endpoint, channel: 'sms',
    status: 'to_review', revision: 1, recipient: { name: 'Studio proofreader', address: '+447700900123', seed: draftID },
    agent: null, from: '+447700900120', preparedAt: dated, reason: '', findings: [], evidence: [],
    message: { body: 'Check the proof.' }, agentMessage: null, rewritten: false, canSend: false, canChange: true }
  const advance = () => { item = { ...item, revision: item.revision + 1, message: { body: 'The artwork changed.' } } }
  async function handle(route, request, shared) {
    if (await accountActivity(route, request, base, shared) !== false) return
    if (recordTask(route, request) !== false || newsletter(route, request) !== false) return
    const { pathname, searchParams: params } = new URL(request.url())
    const method = request.method()
    const json = data => route.fulfill({ json: { data } })
    const error = (status, code) => route.fulfill({ status, json: { error: { code, message: code } } })
    // The People directory and record requests must use the same HubSpot connection and record.
    if (method === 'GET' && (pathname === '/api/v1/comms/contacts' || pathname === '/api/v1/comms/customers')) {
      return shared(data => {
        const bind = record => ({ ...record, key: { provider: 'hubspot', orgId: 'org',
          teamId: 'external-team', recordId: 'person-1' } })
        if (data.rows) return { ...data, rows: data.rows.map(row => row.record
          ? { ...row, record: bind(row.record), seed: 'hubspot:external-team:person-1' } : row) }
        return { ...data, records: data.records.map(bind) }
      })
    }
    if (pathname === '/api/v1/comms/crm-records/objects' && (params.get('role') === 'location'
      || params.get('objectId') === base.objects.location)) {
      if (params.get('teamId') !== base.ids.team) return error(403, 'CRM_SCOPE_NOT_FOUND')
      const limit = Number(params.get('limit') ?? 25)
      const cursor = params.get('cursor')
      const scope = [params.get('query') ?? '', limit].join(':')
      const start = cursor ? Number(cursor.split(':').at(-1)) : 0
      if (![10, 25, 50, 100].includes(limit) || (cursor && (cursor !== scope + ':' + start
        || !Number.isInteger(start) || start < 1))) return error(400, 'INVALID_CURSOR')
      return shared(data => {
        const rows = params.get('recordState') === 'deleted' ? [] : data.records
        const nextCursor = start + limit < rows.length ? scope + ':' + (start + limit) : null
        return { records: rows.slice(start, start + limit), scopes: [{ teamId: base.ids.team, status: 'ready', nextCursor }], nextCursor }
      })
    }
    if (pathname === '/api/v1/comms/contact-assignments' && params.get('teamId') === base.ids.team
      && params.get('provider') === 'hubspot' && params.get('kind') === 'location'
      && params.get('objectId') === base.objects.location && params.get('recordId') === 'quay-26') {
      return json({ identities: [{ id: base.ids.identity, contactId: base.ids.contact, provider: 'email',
        senderKey: 'casey@acme.example', senderLabel: 'Casey Morgan' }] })
    }
    const person = '/api/v1/comms/contacts/' + base.ids.contact
    if (pathname === person && method === 'GET') return shared(data => {
      assignmentRevision ??= data.contact.revision
      return { ...data, contact: { ...data.contact, revision: assignmentRevision,
        identities: data.contact.identities.map(identity => ({ ...identity, assignment })) } }
    })
    if (pathname === person + '/identities/' + base.ids.identity + '/assignment' && method === 'PUT') {
      const input = request.postDataJSON()
      const receipt = receipts.get(input.requestId)
      if (receipt) return receipt === JSON.stringify(input) ? json({ contactId: base.ids.contact }) : error(409, 'MISMATCH')
      if (!input.requestId || input.expectedRevision !== assignmentRevision ||
        ['provider', 'kind', 'objectId', 'recordId'].some(key => input.expectedTarget?.[key] !== assignment?.[key])) {
        return error(409, 'STALE_CONTACT')
      }
      const target = input.target
      const row = target && base.records.get(target.objectId)?.get(target.recordId)
      if (target && (!row || target.provider !== 'hubspot' || base.objects[target.kind] !== target.objectId)) {
        return error(400, 'WRONG_CRM')
      }
      assignment = target ? { ...target, status: 'ready', label: row.displayName } : null
      assignmentRevision++
      receipts.set(input.requestId, JSON.stringify(input))
      return json({ contactId: base.ids.contact })
    }
    if (pathname === mail + '/folders' && method === 'GET') return json({
      folders: [
        { id: 'INBOX', name: 'Inbox', role: 'inbox', unreadCount: 0, selectable: true },
        { id: folder, name: folder, role: 'custom', unreadCount: markedRead ? 0 : 1, selectable: true },
      ],
    })
    if (decodeURIComponent(pathname) === `/api/v1/identity/accounts/mailbox:${mailAccountIds.operations}/mail-automation`) return json({
      canManage: true, defaultAction: 'inherit', folderActions: {}, agents: [],
      folders: ['INBOX', folder].map(id => ({ id, name: id, excluded: false })),
    })
    if (pathname === mail + '/threads' && params.has('folder') && params.get('folder') !== 'INBOX') return json({
      items: params.get('folder') === folder ? [{ id: 'studio-proof', subject: 'November colour proof',
        from: 'Casey <casey@example.test>', snippet: bytes, unread: !markedRead, receivedAt: dated,
        messageCount: 1, hasAttachments: true }] : [],
    })
    if (pathname === thread + '/read' && method === 'POST') {
      const body = request.postDataJSON()
      if (body.folder !== folder || JSON.stringify(body.messageIds) !== '["studio-message"]') return error(400, 'INVALID_READ')
      markedRead = true
      return json({ markedRead: true })
    }
    if (pathname === thread || pathname === attachment) {
      if (params.get('folder') !== folder || method !== 'GET') return error(404, 'NOT_FOUND')
      if (pathname === attachment) {
        previews++
        return route.fulfill({ contentType: 'text/plain', body: bytes })
      }
      return json({ id: 'studio-proof', earlierMessagesMayExist: false, messages: [{
        id: 'studio-message', threadId: 'studio-proof', messageId: '<proof@example.test>', inReplyTo: null,
        from: 'Casey <casey@example.test>', replyTo: 'proofs@example.test', to: ['inbox@team.example'], cc: [],
        subject: 'November colour proof', bodyFormat: 'html', receivedAt: dated,
        body: '<span style="display:none"/><p>Please review the <strong>proof</strong>.</p>',
        blockedRemoteContent: false, attachments: [{ filename: 'studio-proof.txt', contentType: 'text/plain',
          sizeBytes: Buffer.byteLength(bytes), downloadPath: attachment + '?folder=' + encodeURIComponent(folder) }],
      }] })
    }
    if (pathname === mail + '/send') return error(403, 'FIXTURE_SEND_DISABLED')
    if (pathname === '/api/v1/comms/outbox/summary') return shared(data => ({ ...data, counts: { ...data.counts, to_review: 1 } }))
    if (pathname === outbox) return json({ truncated: false, items: params.get('view') === 'to_review'
      && !params.has('conversationId') ? [item] : [] })
    if (pathname === outbox + '/' + draftID) {
      if (method === 'GET') return json(item)
      if (method !== 'PATCH') return error(405, 'METHOD_NOT_ALLOWED')
      const input = request.postDataJSON()
      if (input.expectedRevision !== item.revision) {
        staleWrites++
        return error(409, 'OUTBOX_REVISION_CONFLICT')
      }
      if (typeof input.message?.body !== 'string' || !input.editSession || !input.idempotencyKey) return error(400, 'INVALID_EDIT')
      item = { ...item, revision: item.revision + 1, message: { body: input.message.body } }
      if (concurrentEdit) {
        concurrentEdit = false
        advance()
      }
      if (loseEditReceipt) {
        loseEditReceipt = false
        return error(503, 'RESPONSE_LOST')
      }
      return json(item)
    }
    if (pathname.startsWith(outbox + '/' + draftID + '/')) {
      if (method === 'POST' && ['/send', '/schedule'].some(action => pathname.endsWith(action))) dispatchAttempts++
      return error(403, 'FIXTURE_ACTION_DISABLED')
    }
    return false
  }
  return { base, advance,
    raceEdit: () => {
      // Make confirmation reachable. The fake endpoint still refuses every dispatch.
      item = { ...item, canSend: true }
      concurrentEdit = true
    },
    loseReceipt: () => { loseEditReceipt = true },
    state: () => ({ markedRead, previews, staleWrites, dispatchAttempts, outboxBody: item.message.body }), handle }
}

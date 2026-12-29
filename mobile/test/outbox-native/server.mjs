// A loopback server for the native Outbox pages: two prepared emails, the first from an address this
// person does not answer on. `GET /__state` returns what it was sent; `POST /__reset` starts again.
import { createServer } from 'node:http'

const FIRST = 'a0000000-0000-4000-8000-000000000001'
const BODY = `Hello NAME,

thank you for approving the proof. Before we print we need **one decision** from you: the paper.

- Recycled matt, 120 g, as in the last two runs
- Coated silk, 135 g, with stronger colours

The recycled stock is on our shelf, so the run could start on Monday. The silk takes three working days to arrive and moves the delivery to the end of the week.

We would choose the recycled stock again, because the invitation is mostly text and the colours in the photograph stay calm on it. If the photograph matters more to you, the silk is worth the wait.

A short answer to this email is enough. We will then send the final schedule and reserve the press.

Best regards`

const senders = [
  { id: 'studio', address: 'studio@example.invalid', label: 'Studio', privateMailbox: false, signatureAccountId: 'mailbox:studio' },
  { id: 'own', address: 'jamie@example.invalid', label: 'Jamie', privateMailbox: true, signatureAccountId: 'mailbox:own' },
]
let items, versions, sent, keys, confirmed, refuseEdits

function reset() {
  versions = []
  sent = []
  confirmed = []
  refuseEdits = false
  keys = new Map()
  items = [[FIRST, 'Alex Morgan'], ['a0000000-0000-4000-8000-000000000002', 'Sam Lee']].map(([id, name]) => {
    const [first] = name.split(' ')
    const message = { subject: 'Paper for the spring run', body: BODY.replace('NAME', first), trackOpens: true }
    return {
      id, revision: 1, contentVersion: 1, channel: 'email', status: 'to_review', canChange: true, canSend: true,
      endpointId: id === FIRST ? 'colleague' : 'studio',
      from: id === FIRST ? 'robin@example.invalid' : 'studio@example.invalid',
      requestId: 'proofs', requestTitle: 'Spring proofs', agent: { id: 'studio', name: 'Studio agent' },
      trackingAllowed: true, recipient: { name, seed: name, address: `${first.toLowerCase()}@example.invalid` },
      reason: 'The proof was approved but the paper is not chosen yet.',
      findings: [{ text: 'Two earlier runs used recycled stock.' }],
      evidence: [{ id: 'brief', label: 'Print brief', detail: 'Studio', href: '/documents/shared/brief' }],
      message, agentMessage: message,
    }
  })
}

class Refusal extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
  }
}

/** What the server does to the words it is given. */
function save(item, words) {
  const addresses = [words.to, words.cc].filter(Boolean).flatMap((line) => line.split(','))
  if (addresses.some((address) => !address.includes('@'))) throw new Refusal(422, 'OUTBOX_RECIPIENTS_INVALID')
  const message = { ...words, subject: words.subject.trim() }
  if (!message.cc) delete message.cc
  item.endpointId = message.senderEndpointId ?? item.endpointId
  item.message = message
  item.contentVersion += 1
  versions.unshift({ ...message, id: `v${item.contentVersion}`, version: item.contentVersion, authorName: 'Jamie', savedAt: new Date().toISOString() })
}

function answer(method, [id, action, number], body) {
  const item = items.find((row) => row.id === id)
  if (!item) throw new Refusal(404, 'NOT_FOUND')
  if (action === 'versions') return number ? versions.find((row) => `${row.version}` === number) : { versions }
  if (method === 'GET') return item
  if (action === 'seen') {
    item.seen = true
    return { id, seen: true, contentVersion: item.contentVersion }
  }
  if (body.idempotencyKey && keys.get(body.idempotencyKey) === item.revision) return item
  if (body.expectedRevision !== item.revision) throw new Refusal(409, 'OUTBOX_REVISION_CONFLICT')
  if (method === 'PATCH') {
    if (refuseEdits) throw new Refusal(503, 'UNAVAILABLE')
    save(item, body.message)
  } else {
    sent.push({ id, action, message: body.message, endpointId: item.endpointId })
    if (action === 'send') Object.assign(item, { status: 'sent', sent: { conversationId: 'client' } })
    if (action === 'schedule') Object.assign(item, { status: 'scheduled', scheduled: { at: body.sendAt, by: 'Jamie' } })
    if (action === 'send-back') Object.assign(item, { status: 'with_agent', sentBack: { note: body.note } })
    if (action === 'skip') item.status = 'skipped'
    if (action === 'restore' || action === 'unschedule') item.status = 'to_review'
  }
  item.revision += 1
  if (method === 'PATCH') keys.set(body.idempotencyKey, item.revision)
  return item
}

function respond(method, path, body) {
  if (path === '/__reset') reset()
  if (path === '/__refuse-edits') refuseEdits = true
  if (path.startsWith('/__')) return { items, versions, sent, confirmed }
  if (path === '/api/auth/me') return { user: { displayName: 'Jamie Hart' }, auth: { providerType: 'password' } }
  if (/^\/api\/v1\/identity\/accounts\/.+\/signature$/u.test(path)) return { enabled: true, canManage: true }
  const route = path.replace('/api/v1/comms', '')
  if (route === '/endpoints') return { endpoints: senders.map((row) => ({ ...row, canSend: true, channel: 'email', kind: 'email' })) }
  if (route === '/email-signature') return { template: {} }
  if (route === '/email-signature/values/me') return { values: { PHONE: '+44 20 7946 0018' } }
  if (route === '/email-signature/catalog') return {
    canChoose: true, signatureId: 'warm', templates: [
      { id: 'warm', name: 'Studio', bodyMarkdown: '**{FULL_NAME}**\nMaple Studio\n{EMAIL}\n{PHONE}', design: {} },
      { id: 'short', name: 'Short', bodyMarkdown: '{FULL_NAME}, Maple Studio', design: {} },
    ],
  }
  if (route === '/email-media/check') return { documents: [], refusals: [] }
  if (route === '/email-media/link-preview') throw new Refusal(422, 'NO_PREVIEW')
  const waiting = items.filter((row) => row.status === 'to_review')
  if (route === '/outbox/email-senders') return { senders }
  if (route === '/outbox/summary') return {
    counts: { to_review: waiting.length }, requests: [{ id: 'proofs', label: 'Spring proofs' }],
  }
  if (route === '/outbox/requests/proofs') return { counts: { to_review: waiting.length } }
  if (route === '/outbox/items') return { items: waiting }
  if (route === '/outbox/send-all' && method === 'POST') {
    confirmed = body.confirmed ?? []
    return { queued: confirmed.length, skipped: 0, pacing: 'mailbox', estimatedSeconds: 60 }
  }
  if (route.startsWith('/outbox/items/')) return answer(method, route.split('/').slice(3), body)
  throw new Refusal(404, 'NOT_FOUND')
}

reset()
const server = createServer(async (request, response) => {
  let text = ''
  for await (const part of request) text += part
  const path = request.url.split('?')[0]
  let status = 200
  let reply
  try {
    reply = { data: respond(request.method, path, text ? JSON.parse(text) : null) }
  } catch (error) {
    status = error.status ?? 500
    reply = { error: { code: error.message, message: error.message } }
  }
  if (!path.startsWith('/__')) console.log(request.method, path, status)
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(reply))
})
// Port 0 lets the system choose a free one; the line below tells run.sh which.
server.listen(Number(process.env.OUTBOX_PORT ?? 6531), '127.0.0.1', () => console.log(`ready ${server.address().port}`))

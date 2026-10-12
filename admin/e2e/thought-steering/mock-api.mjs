// The API the steering fixture reads, played by the runner so every request is
// one the suite can assert on the wire. One instance per browser context: a
// reload of the page keeps it, which is what lets the suite ask whether a row
// is still there after one.

export const TOKEN = 'thought-steering-fixture'
const id = (tail) => `70000000-0000-4000-8000-${String(tail).padStart(12, '0')}`

export const ids = {
  agent: id(3),
  anna: id(23),
  annaAsk: id(111),
  dmAsk: id(103),
  dmThread: id(2),
  earlyAsk: id(101),
  earlyReply: id(102),
  earlyThreadReply: id(104),
  me: id(22),
  runMain: id(1),
  runShared: id(7),
  runThread: id(6),
  sharedAsk: id(112),
  sharedThread: id(12),
}

const people = {
  [ids.anna]: { displayName: 'Anna Novák', id: ids.anna },
  [ids.me]: { displayName: 'Ondřej Rafaj', id: ids.me },
}

const at = (minute) => new Date(Date.UTC(2026, 9, 12, 8, minute)).toISOString()

const eyes = (messageId) => ({ agentId: ids.agent, createdAt: at(59), emoji: '👀', id: `eyes-${messageId}`, messageId })

const message = ({ content, createdAt, messageId, reactions = [], rootMessageId = null, threadId, userId = null }) => ({
  agentId: userId ? null : ids.agent,
  attachmentCount: 0,
  author: userId ? { ...people[userId], avatarAttachmentId: null, avatarUrl: null } : null,
  content,
  createdAt,
  id: messageId,
  metadata: userId ? { authorship: 'person' } : {},
  reactions,
  replyCount: 0,
  role: userId ? 'user' : 'assistant',
  rootMessageId,
  threadId,
  userId,
})

const user = (person, channelId) => ({
  channelIds: [channelId], createdAt: at(0), displayName: person.displayName,
  email: `${person.displayName.split(' ')[0].toLowerCase()}@example.test`, id: person.id, role: 'member', updatedAt: at(0),
})

const thinkingEntries = (count) => [
  ['1', 'reasoning', 'Listing the receipts folder for September before adding anything up.'],
  ['2', 'tool', 'executor_terminal_run: ls ~/Receipts/2026-09'],
  ['3', 'reasoning', 'Forty-one receipts. Grouping them by supplier from the file names first.'],
  ['4', 'tool', 'executor_terminal_run: grep -h "Total" ~/Receipts/2026-09/*.txt'],
].slice(0, count).map(([chunk, kind, content], index) => ({ content, createdAt: at(index), id: chunk, kind }))

export const createMockApi = () => {
  const main = {
    [ids.dmThread]: [
      { ...message({ content: 'Can you sort the September receipts into folders?', createdAt: at(1),
        messageId: ids.earlyAsk, threadId: ids.dmThread, userId: ids.me }),
      lastReplyAt: at(3), replyCount: 1, replyParticipantIds: [ids.agent] },
      message({ content: 'Done — they are in ~/Receipts/2026-09, one folder per supplier.', createdAt: at(5),
        messageId: ids.earlyReply, threadId: ids.dmThread }),
      message({ content: 'Now total the September receipts by supplier, please.', createdAt: at(50),
        messageId: ids.dmAsk, reactions: [eyes(ids.dmAsk)], threadId: ids.dmThread, userId: ids.me }),
    ],
    [ids.sharedThread]: [
      message({ content: 'Has anyone pulled the Q3 numbers yet?', createdAt: at(40),
        messageId: ids.annaAsk, threadId: ids.sharedThread, userId: ids.anna }),
      message({ content: '@Maxis can you pull the Q3 sales total from the ledger?', createdAt: at(50),
        messageId: ids.sharedAsk, reactions: [eyes(ids.sharedAsk)], threadId: ids.sharedThread, userId: ids.me }),
    ],
  }
  const replies = {
    [ids.earlyAsk]: [message({ content: 'I will put a summary of each folder here as I go.', createdAt: at(3),
      messageId: ids.earlyThreadReply, rootMessageId: ids.earlyAsk, threadId: ids.dmThread })],
    [ids.sharedAsk]: [],
  }
  const run = (runId, rootMessageId, count) => ({
    ended: false, entries: thinkingEntries(count), inputs: [],
    run: { agentId: ids.agent, id: runId, rootMessageId, status: 'running' },
  })
  const runs = {
    [ids.runMain]: run(ids.runMain, null, 4),
    [ids.runShared]: run(ids.runShared, ids.sharedAsk, 2),
    [ids.runThread]: run(ids.runThread, ids.earlyAsk, 4),
  }
  const state = { messagePosts: [], requests: [], steers: [], tolerated: [], unexpected: [] }
  let sent = 0

  const allMessages = () => [...Object.values(main).flat(), ...Object.values(replies).flat()]
  const findMessage = (messageId) => allMessages().find((entry) => entry.id === messageId)
  const view = (input) => ({
    chunkId: input.chunkId ?? null, content: input.content, createdAt: input.createdAt,
    dropReason: input.dropReason ?? null, id: input.id, runId: input.runId, state: input.state,
  })

  const json = (route, data, status = 200) => route.fulfill({ json: { data }, status })
  const refuse = (route, status, code) => route.fulfill({ json: { error: { code, message: code } }, status })

  const handle = async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const { pathname: path } = url
    const method = request.method()
    state.requests.push(`${method} ${path}${url.search}`)
    if (request.headers().authorization !== `Bearer ${TOKEN}`) {
      state.unexpected.push(`${method} ${path} without the session`)
      return refuse(route, 401, 'UNAUTHORIZED')
    }
    if (method === 'GET' && path === '/api/users') {
      return json(route, [user(people[ids.me], id(5)), user(people[ids.anna], id(5))])
    }
    // Pictures nobody uploaded: the tiles draw initials.
    if (method === 'GET' && /^\/api\/(users|agents)\/[^/]+\/avatar$/.test(path)) return refuse(route, 404, 'NOT_FOUND')
    let match = path.match(/^\/api\/threads\/([^/]+)\/messages\/([^/]+)$/)
    if (method === 'GET' && match) {
      const found = findMessage(match[2])
      return found ? json(route, { message: found }) : refuse(route, 404, 'MESSAGE_NOT_FOUND')
    }
    match = path.match(/^\/api\/threads\/([^/]+)\/messages$/)
    if (match && method === 'GET') {
      const root = url.searchParams.get('rootMessageId')
      const data = root ? replies[root] ?? [] : main[match[1]] ?? []
      return route.fulfill({ json: { data, meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    }
    if (match && method === 'POST') {
      const body = request.postDataJSON()
      state.messagePosts.push(body)
      const existing = allMessages().find((entry) => entry.clientMessageId === body.clientMessageId)
      if (existing) return json(route, { message: existing, pendingAgentInvites: [] })
      sent += 1
      const created = {
        ...message({ content: body.content, createdAt: at(55 + sent), messageId: id(200 + sent),
          rootMessageId: body.rootMessageId ?? null, threadId: match[1], userId: ids.me }),
        clientMessageId: body.clientMessageId,
      }
      if (body.rootMessageId) (replies[body.rootMessageId] ??= []).push(created)
      else (main[match[1]] ??= []).push(created)
      return json(route, { message: created, pendingAgentInvites: [] }, 201)
    }
    match = path.match(/^\/api\/threads\/[^/]+\/runs\/([^/]+)\/thinking$/)
    if (match && method === 'GET' && runs[match[1]]) {
      const { entries, inputs, run: record } = runs[match[1]]
      return json(route, { entries, run: record, steeringInputs: inputs.map(view), truncated: false })
    }
    match = path.match(/^\/api\/runs\/([^/]+)\/steer$/)
    if (match && method === 'POST' && runs[match[1]]) {
      const body = request.postDataJSON()
      state.steers.push(body)
      const target = runs[match[1]]
      const known = target.inputs.find((input) => input.id === body.id)
      if (known) return json(route, view(known))
      if (target.ended) return refuse(route, 409, 'RUN_NOT_STEERABLE')
      const input = { content: body.content, createdAt: at(57), id: body.id, runId: match[1], state: 'waiting' }
      target.inputs.push(input)
      return json(route, view(input), 201)
    }
    // Reads the composers' extras make — research readiness, a computer lease,
    // the project directory — which this fixture has nothing behind.
    if (method === 'GET' && path === '/api/integrations/products') {
      state.tolerated.push(`${method} ${path}`)
      return json(route, [])
    }
    if (method === 'GET' && /^\/api\/(deep-water|executor-leases)/.test(path)) {
      state.tolerated.push(`${method} ${path}`)
      return refuse(route, 404, 'NOT_FOUND')
    }
    if (method === 'GET' && path === '/api/projects') {
      state.tolerated.push(`${method} ${path}`)
      return json(route, [])
    }
    state.unexpected.push(`${method} ${path}`)
    return refuse(route, 404, 'NOT_FOUND')
  }

  return {
    handle,
    state,
    messages: allMessages,
    // The run reads a thought steer at its next step: one `message` chunk where it read it.
    takeSteer: (runId, inputId, chunkId) => {
      const target = runs[runId]
      const input = target.inputs.find((entry) => entry.id === inputId)
      Object.assign(input, { chunkId, state: 'taken' })
      target.entries.push({ authorUserId: ids.me, content: input.content, createdAt: at(58), id: chunkId,
        kind: 'message', messageId: null })
    },
    // The run reads a chat message: 👀 on it, and its chunk in the log.
    readMessage: (runId, messageId, chunkId) => {
      const read = findMessage(messageId)
      read.reactions = [...(read.reactions ?? []), eyes(messageId)]
      runs[runId].entries.push({ authorUserId: read.userId, content: read.content, createdAt: at(58), id: chunkId,
        kind: 'message', messageId })
    },
    think: (runId, chunkId, content) => {
      runs[runId].entries.push({ content, createdAt: at(59), id: chunkId, kind: 'reasoning' })
    },
    // The run ends with steers unread: the cleanup records why.
    endRun: (runId, reason) => {
      const target = runs[runId]
      target.ended = true
      target.run = { ...target.run, status: 'completed' }
      for (const input of target.inputs) {
        if (input.state === 'waiting') Object.assign(input, { dropReason: reason, state: 'dropped' })
      }
    },
  }
}

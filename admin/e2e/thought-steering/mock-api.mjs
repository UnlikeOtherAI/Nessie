// The API the steering fixture reads, played by the runner so every request is
// one the suite can assert on the wire. One instance per browser context: a
// reload of the page keeps it, which is what lets the suite ask whether a row
// is still there after one.

export const TOKEN = 'thought-steering-fixture'
const id = (tail) => `70000000-0000-4000-8000-${String(tail).padStart(12, '0')}`

export const ids = {
  agent: id(3),
  fin: id(31),
  finAvatar: id(32),
  anna: id(23),
  annaAsk: id(111),
  annaReply: id(113),
  dmAsk: id(103),
  dmThread: id(2),
  earlyAsk: id(101),
  earlyReply: id(102),
  earlySteer: id(105),
  earlyThoughtSteer: id(401),
  earlyThreadReply: id(104),
  me: id(22),
  pauseNotice: id(301),
  runAnna: id(9),
  runEarly: id(8),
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

// An agent's message carries `postedByRunId` when a run posted it, as the
// worker writes it: the doorway back to that run's thought process.
const message = ({
  content, createdAt, messageId, postedByRunId = null, reactions = [], rootMessageId = null, runStop, threadId,
  userId = null,
}) => ({
  agentId: userId ? null : ids.agent,
  attachmentCount: 0,
  author: userId ? { ...people[userId], avatarAttachmentId: null, avatarUrl: null } : null,
  content,
  createdAt,
  id: messageId,
  metadata: userId ? { authorship: 'person' } : {
    ...(postedByRunId ? { postedByRunId } : {}), ...(runStop ? { runStop } : {}),
  },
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

const agent = (agentId, name, role, extra = {}) => ({
  channelIds: [id(4), id(5)], createdAt: at(0), id: agentId, lastActivityAt: at(0), name, role,
  status: 'idle', todosEnabled: false, updatedAt: at(0), visibility: 'team', ...extra,
})

const thinkingEntries = (count) => [
  ['1', 'reasoning', 'Listing the receipts folder for September before adding anything up.'],
  ['2', 'tool', 'executor_terminal_run: ls ~/Receipts/2026-09'],
  ['3', 'reasoning', 'Forty-one receipts. Grouping them by supplier from the file names first.'],
  ['4', 'tool', 'executor_terminal_run: grep -h "Total" ~/Receipts/2026-09/*.txt'],
].slice(0, count).map(([chunk, kind, content], index) => ({ content, createdAt: at(index), id: chunk, kind }))

export const EARLY_STEER = 'Put the Alza ones under Electronics.'
export const EARLY_THOUGHT_STEER = 'Skip the duplicates folder, those are already filed.'

// The run that sorted the receipts, long finished: it read the person's chat
// message mid-run, and ended before reading their thought steer.
const earlyRun = () => ({
  ended: true,
  entries: [
    { content: 'Reading the file names in ~/Receipts/2026-09 to find each supplier.', createdAt: at(1), id: '11',
      kind: 'reasoning' },
    { content: 'executor_terminal_run: ls ~/Receipts/2026-09', createdAt: at(1), id: '12', kind: 'tool' },
    { authorUserId: ids.me, content: EARLY_STEER, createdAt: at(2), id: '13', kind: 'message',
      messageId: ids.earlySteer },
    { content: 'Alza goes under Electronics, as asked; everything else by supplier.', createdAt: at(3), id: '14',
      kind: 'reasoning' },
    { content: 'executor_terminal_run: mkdir -p ~/Receipts/2026-09/Electronics', createdAt: at(3), id: '15',
      kind: 'tool' },
  ],
  inputs: [{ content: EARLY_THOUGHT_STEER, createdAt: at(4), dropReason: 'finished', id: ids.earlyThoughtSteer,
    runId: ids.runEarly, state: 'dropped' }],
  run: { agentId: ids.agent, id: ids.runEarly, rootMessageId: null, status: 'completed' },
  threadId: ids.dmThread,
})

export const createMockApi = () => {
  const main = {
    [ids.dmThread]: [
      { ...message({ content: 'Can you sort the September receipts into folders?', createdAt: at(1),
        messageId: ids.earlyAsk, threadId: ids.dmThread, userId: ids.me }),
      lastReplyAt: at(3), replyCount: 1, replyParticipantIds: [ids.agent] },
      message({ content: EARLY_STEER, createdAt: at(2), messageId: ids.earlySteer, reactions: [eyes(ids.earlySteer)],
        threadId: ids.dmThread, userId: ids.me }),
      message({ content: 'Done — they are in ~/Receipts/2026-09, one folder per supplier.', createdAt: at(5),
        messageId: ids.earlyReply, postedByRunId: ids.runEarly, threadId: ids.dmThread }),
      message({ content: 'Now total the September receipts by supplier, please.', createdAt: at(50),
        messageId: ids.dmAsk, reactions: [eyes(ids.dmAsk)], threadId: ids.dmThread, userId: ids.me }),
    ],
    [ids.sharedThread]: [
      message({ content: 'Has anyone pulled the Q3 numbers yet?', createdAt: at(40),
        messageId: ids.annaAsk, threadId: ids.sharedThread, userId: ids.anna }),
      // Anna's run read her own mail: the room has the answer, not the thinking.
      message({ content: 'Q3 sales so far are 412,800 EUR, up 6% on Q2.', createdAt: at(41),
        messageId: ids.annaReply, postedByRunId: ids.runAnna, threadId: ids.sharedThread }),
      message({ content: '@Maxis can you pull the Q3 sales total from the ledger?', createdAt: at(50),
        messageId: ids.sharedAsk, reactions: [eyes(ids.sharedAsk)], threadId: ids.sharedThread, userId: ids.me }),
    ],
  }
  const replies = {
    [ids.earlyAsk]: [message({ content: 'I will put a summary of each folder here as I go.', createdAt: at(3),
      messageId: ids.earlyThreadReply, rootMessageId: ids.earlyAsk, threadId: ids.dmThread })],
    [ids.sharedAsk]: [],
  }
  const run = (runId, rootMessageId, count, threadId) => ({
    ended: false, entries: thinkingEntries(count), inputs: [],
    run: { agentId: ids.agent, id: runId, rootMessageId, status: 'running' }, threadId,
  })
  const runs = {
    [ids.runEarly]: earlyRun(),
    [ids.runMain]: run(ids.runMain, null, 4, ids.dmThread),
    [ids.runShared]: run(ids.runShared, ids.sharedAsk, 2, ids.sharedThread),
    [ids.runThread]: run(ids.runThread, ids.earlyAsk, 4, ids.dmThread),
  }
  // A run whose thinking the viewer may not read: the full log answers 404.
  const withheld = new Set([ids.runAnna])
  const state = { messagePosts: [], requests: [], steers: [], tolerated: [], unexpected: [] }
  let sent = 0

  const allMessages = () => [...Object.values(main).flat(), ...Object.values(replies).flat()]
  const findMessage = (messageId) => allMessages().find((entry) => entry.id === messageId)
  const view = (input) => ({
    chunkId: input.chunkId ?? null, content: input.content, createdAt: input.createdAt,
    dropReason: input.dropReason ?? null, id: input.id, runId: input.runId, state: input.state,
    sentToChatAt: input.sentToChatAt ?? null, sentMessageId: input.sentMessageId ?? null,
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
    if (method === 'GET' && /^\/api\/v1\/agents\/runs\/[^/]+\/started-by$/.test(path)) return json(route, [])
    if (method === 'GET' && path === '/api/v1/identity/users') {
      return json(route, [user(people[ids.me], id(5)), user(people[ids.anna], id(5))])
    }
    if (method === 'GET' && path === '/api/v1/agents') {
      return json(route, [
        agent(ids.agent, 'Maxis', 'Bookkeeper'),
        agent(ids.fin, 'Fin', 'Researcher', { avatarAttachmentId: ids.finAvatar }),
      ])
    }
    if (method === 'GET' && path === '/api/v1/messaging/personal-assistant') return json(route, null)
    if (method === 'GET' && Object.keys(main).some(thread => path === `/api/v1/agents/threads/${thread}/waiting-card`)
      && url.searchParams.has('channelId')) return json(route, { card: null })
    if (method === 'GET' && path === `/api/attachments/${ids.finAvatar}`) {
      return route.fulfill({ contentType: 'image/svg+xml', body:
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#2563eb"/><text x="6" y="18" fill="white">F</text></svg>' })
    }
    // Pictures nobody uploaded: the tiles draw initials.
    if (method === 'GET' && /^\/api\/v1\/(identity\/users|agents)\/[^/]+\/avatar$/.test(path)) return refuse(route, 404, 'NOT_FOUND')
    let match = path.match(/^\/api\/v1\/messaging\/threads\/([^/]+)\/messages\/([^/]+)$/)
    if (method === 'GET' && match) {
      const found = findMessage(match[2])
      return found ? json(route, { message: found }) : refuse(route, 404, 'MESSAGE_NOT_FOUND')
    }
    match = path.match(/^\/api\/v1\/messaging\/threads\/([^/]+)\/messages$/)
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
      for (const target of Object.values(runs)) {
        const input = target.inputs.find((entry) => entry.id === body.clientMessageId && entry.state === 'dropped')
        if (input && target.threadId === match[1] && target.run.rootMessageId === (body.rootMessageId ?? null)) {
          Object.assign(input, { sentToChatAt: created.createdAt, sentMessageId: created.id })
        }
      }
      return json(route, { message: created, pendingAgentInvites: [] }, 201)
    }
    match = path.match(/^\/api\/v1\/messaging\/threads\/[^/]+\/runs\/([^/]+)\/thinking$/)
    if (match && method === 'GET' && withheld.has(match[1])) return refuse(route, 404, 'RUN_NOT_FOUND')
    if (match && method === 'GET' && runs[match[1]]) {
      const { entries, inputs, run: record } = runs[match[1]]
      return json(route, { entries, run: record, steeringInputs: inputs.map(view), truncated: false })
    }
    match = path.match(/^\/api\/v1\/agents\/runs\/([^/]+)\/steer$/)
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
    if (method === 'GET' && path === '/api/v1/integrations/products') {
      state.tolerated.push(`${method} ${path}`)
      return json(route, [])
    }
    if (method === 'GET' && /^\/api\/v1\/(integrations\/products\/deep-water|executors\/executor-leases)/.test(path)) {
      state.tolerated.push(`${method} ${path}`)
      return refuse(route, 404, 'NOT_FOUND')
    }
    if (method === 'GET' && path === '/api/v1/tasks/projects') {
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
    publishAnswer: (runId, content) => {
      const target = runs[runId]
      target.ended = true
      target.run = { ...target.run, status: 'completed' }
      const answer = message({
        content, createdAt: at(59), messageId: id(303), postedByRunId: runId, threadId: target.threadId,
      })
      answer.metadata.replyStartedAt = at(54)
      main[target.threadId].push(answer)
      return answer.id
    },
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
    readAgentMessage: (runId, chunkId, content) => {
      const posted = { ...message({ content, createdAt: at(58), messageId: id(302), threadId: runs[runId].threadId }),
        agentId: ids.fin }
      main[runs[runId].threadId].push(posted)
      runs[runId].entries.push({ authorAgentId: ids.fin, authorUserId: null, content, createdAt: at(58), id: chunkId,
        kind: 'message', messageId: posted.id })
      return posted.id
    },
    // The run ends with steers unread: the cleanup records why. A paused run
    // leaves its notice where it answers, recording the run that posted it.
    endRun: (runId, reason) => {
      const target = runs[runId]
      target.ended = true
      target.run = { ...target.run, status: 'completed' }
      for (const input of target.inputs) {
        if (input.state === 'waiting') Object.assign(input, { dropReason: reason, state: 'dropped' })
      }
      if (reason !== 'paused') return
      const notice = { continuable: false, key: 'paused', partial: false, version: 1 }
      const { rootMessageId } = target.run
      const posted = message({
        content: 'paused', createdAt: at(58), messageId: ids.pauseNotice, postedByRunId: runId, rootMessageId,
        runStop: { continuable: false, notice, runId, stopReason: 'paused' }, threadId: target.threadId,
      })
      if (rootMessageId) (replies[rootMessageId] ??= []).push(posted)
      else (main[target.threadId] ??= []).push(posted)
    },
  }
}

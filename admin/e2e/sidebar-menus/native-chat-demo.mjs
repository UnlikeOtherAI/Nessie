// The chat writes the installed iPhone app makes against `dev:interface-demo`, answered the way the
// API answers them and with no dependency, so a Node process with no workspace build can run it.
//
// Contracts read, not guessed (all under this repository):
//   POST /api/v1/messaging/threads/:threadId/messages   api/src/contracts/messaging.ts (CreateThreadMessageBodySchema),
//                                             api/src/routes/thread-message-create.ts
//   GET  /api/v1/messaging/threads/:threadId/messages      same contract; `?rootMessageId=` lists a root's replies
//   POST /api/v1/messaging/threads/:threadId/messages/:messageId/card-text  returns the text of an unsupported card
//   GET  /api/v1/integrations/products           api/src/routes/integrations/products.ts (`research` block)
//   *    …/deep-water/research-runs…          packages/schemas/src/deep-water-briefs.ts and
//                                             api/src/routes/integrations/research-run*.ts
//
// Only the Product team is the writer. Another team's selection gets what the API gives a person who
// is not in the thread or the team: a 404 for a thread, a "DeepWater is off" for research.
import { channels, conversationId, ids, me } from './fixtures.mjs'
import { futureCardMessage, futureCardText } from './native-chat-demo-card-text.mjs'

const MESSAGE_LIMIT = 4000
const TOPIC_MIN = 3
const TOPIC_MAX = 20_000
const RUNS = '/api/v1/integrations/products/deep-water/research-runs'
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const id = (prefix, n) => `${prefix}-${prefix.slice(-4)}-4${prefix.slice(-3)}-8${prefix.slice(-3)}-${String(n).padStart(12, '0')}`
const messageId = n => id('44444444', n)
const runId = n => id('55555555', n)
const pageMeta = (hasMore = false, nextCursor = null) => ({ hasMore, nextCursor, prevCursor: null })
const failure = (status, code, message, details) => ({
  status, json: { error: { code, message, ...(details === undefined ? {} : { details }) } },
})
const ok = (json, status = 200) => ({ status, json })
const parse = body => {
  try { return { value: body ? JSON.parse(body) : {} } } catch { return { error: true } }
}
const isUuid = value => typeof value === 'string' && uuidPattern.test(value)
const sameKeys = (value, allowed) => Object.keys(value).every(key => allowed.includes(key))
// Match ClientLanguageTagSchema without requiring a build of the schemas package for the demo.
const localePattern = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/
const cardTextLanguages = new Set(['en', 'cs', 'de', 'fr', 'it', 'es'])

// DEEP_WATER_DEFAULT_BRIEF_SETTINGS in packages/schemas/src/deep-water-brief-vocabulary.ts.
const defaultSettings = () => ({
  depth: 'standard', chapterDepth: 'standard', reportLength: 'standard', searchQuality: 'standard',
  languages: [], outputLanguage: 'en', recency: 'any', writingStyle: 'standard',
})
// What the Product team's agents report: the CTO's computer answers, the Designer's does not, and the
// personal assistant has no model chosen yet.
const AVAILABILITY = {
  [ids.cto]: ['online', 'ready'], [ids.designer]: ['offline', 'offline'], [ids.pa]: ['offline', 'unconfigured'],
}
const noViewer = { canCancel: false, canEdit: false, canRetryDelivery: false, canStart: false }

/**
 * `viewer`        the signed-in person: `{ id, displayName, teamId }`.
 * `threads`       every thread a write may land in: `Map<threadId, { channelId, agentIds }>`. A thread with
 *                 an agent is an agent conversation, the only place Set goal exists.
 * `seeds`         `Map<threadId, message[]>` of top-level messages that exist before anyone writes.
 * `cardText`      `(message, language) => string | null` for the demo's scripted card summaries.
 *
 * Where this fixture is deliberately simpler than the API: the planner's first answer, a reply's answer
 * and a launch all settle inside the request that asks for them (the API answers 202 and settles them
 * later through the worker and a realtime event, which this fixture has no stream for), the research
 * card the worker posts into the thread at Start is not posted, and a pasted credential is not refused.
 */
export function createNativeChatDemo({ viewer, threads, seeds, cardText, now = () => new Date() }) {
  const posted = new Map()
  const overlay = new Map()
  const sends = new Map()
  const authorSendKeys = new Map()
  const briefs = new Map()
  const opened = new Map()
  let messageCount = 0
  let runCount = 0

  const topLevel = thread => [...(seeds.get(thread) ?? []), ...(posted.get(thread) ?? [])].filter(m => !m.rootMessageId)
  const everyMessage = thread => [...(seeds.get(thread) ?? []), ...(posted.get(thread) ?? [])]
    .map(message => overlay.get(message.id) ?? message)
  const find = (thread, wanted) => everyMessage(thread).find(message => message.id === wanted)

  const message = (thread, body, extra) => {
    messageCount += 1
    const at = now().toISOString()
    return {
      id: messageId(messageCount), threadId: thread, userId: viewer.id,
      author: { id: viewer.id, displayName: viewer.displayName, avatarUrl: null },
      role: 'user', content: body.content ?? '', createdAt: at, editedAt: null, deletedAt: null,
      isAnnouncement: false, attachmentCount: (body.attachmentIds ?? []).length,
      rootMessageId: body.rootMessageId ?? null, ...extra,
    }
  }

  function createMessage({ thread, body, headers, product }) {
    const known = threads.get(thread)
    if (!product || !known) return failure(404, 'THREAD_NOT_FOUND', 'Thread not found')
    const parsed = parse(body)
    if (parsed.error || typeof parsed.value !== 'object' || parsed.value === null || Array.isArray(parsed.value)) {
      return failure(400, 'VALIDATION_ERROR', 'Invalid body')
    }
    const input = parsed.value
    if (typeof input.content === 'string' && input.content.length > MESSAGE_LIMIT) {
      return { status: 413, json: { error: { code: 'MESSAGE_TOO_LARGE', limit: MESSAGE_LIMIT, length: input.content.length,
        message: `Message is ${input.content.length} characters; the chat limit is ${MESSAGE_LIMIT}. Send as a file instead.` } } }
    }
    const attachments = input.attachmentIds ?? []
    const key = input.clientMessageId ?? headers['idempotency-key']
    const invalid = (input.content !== undefined && typeof input.content !== 'string')
      || !Array.isArray(attachments) || !attachments.every(isUuid)
      || (input.clientMessageId !== undefined && (typeof input.clientMessageId !== 'string'
        || input.clientMessageId.length < 1 || input.clientMessageId.length > 200))
      || (input.rootMessageId !== undefined && !isUuid(input.rootMessageId))
      || (input.explicitGoalIntent !== undefined && input.explicitGoalIntent !== true)
      || (input.alsoSendToChannel !== undefined && typeof input.alsoSendToChannel !== 'boolean')
      || (input.agentMentions !== undefined && !(Array.isArray(input.agentMentions)
        && input.agentMentions.every(m => m?.type === 'agent' && isUuid(m.agentId))))
      || (input.channelMentionUserIds !== undefined && !(Array.isArray(input.channelMentionUserIds)
        && input.channelMentionUserIds.length <= 50 && input.channelMentionUserIds.every(isUuid)))
      || !((input.content?.trim().length ?? 0) > 0 || attachments.length > 0)
    if (invalid) return failure(400, 'VALIDATION_ERROR', 'A message needs content or at least one attachment')
    if (input.explicitGoalIntent && (known.agentIds.length === 0 || input.rootMessageId || !input.content?.trim()
      || input.alsoSendToChannel || input.requiresConfirmation)) {
      return failure(400, 'GOAL_INTENT_UNAVAILABLE', 'Set goal requires a signed-in person posting to an agent conversation.')
    }
    const mentions = (input.agentMentions ?? []).map(mention => mention.agentId)
    if (mentions.some(agent => !known.agentIds.includes(agent))) {
      return failure(400, 'INVALID_AGENT_MENTION', 'That agent is not available in this channel')
    }
    // A retry of the same key by the same person returns the first message and creates nothing.
    const replay = key ? sends.get(thread + '|' + key) : undefined
    if (replay) {
      if ((replay.metadata.explicitGoalIntent === true) !== (input.explicitGoalIntent === true)) {
        return failure(409, 'MESSAGE_INTENT_CONFLICT',
          'This send already exists with a different Set goal choice. Check the conversation before sending again.')
      }
      return ok({ data: { message: overlay.get(replay.id) ?? replay, pendingAgentInvites: [] } })
    }
    if (input.rootMessageId) {
      const root = find(thread, input.rootMessageId)
      if (!root || root.rootMessageId || root.deletedAt || root.requiresConfirmation) {
        return failure(400, 'INVALID_ROOT_MESSAGE', 'rootMessageId must reference a top-level message in this thread')
      }
    }
    const metadata = {
      mentions: { agentIds: mentions, userIds: [] },
      ...(input.explicitGoalIntent ? { explicitGoalIntent: true } : {}),
    }
    const created = message(thread, input, { metadata })
    const list = posted.get(thread) ?? []
    list.push(created)
    if (input.rootMessageId) {
      const root = find(thread, input.rootMessageId)
      overlay.set(root.id, {
        ...root, replyCount: (root.replyCount ?? 0) + 1, unreadReplyCount: 0, lastReplyAt: created.createdAt,
        replyParticipantIds: [...new Set([...(root.replyParticipantIds ?? []), viewer.id])],
      })
      // "Also send to #channel" is a second, top-level copy pointing back at the reply thread.
      if (input.alsoSendToChannel) {
        list.push(message(thread, { content: input.content }, {
          metadata: { mentions: metadata.mentions, replyBroadcast: { rootMessageId: input.rootMessageId } },
        }))
      }
    }
    posted.set(thread, list)
    if (key) {
      sends.set(thread + '|' + key, created)
      authorSendKeys.set(created.id, key)
    }
    return ok({ data: { message: created, pendingAgentInvites: [] } }, 201)
  }

  function listMessages({ thread, query, product }) {
    if (!threads.has(thread)) return null
    const root = query.get('rootMessageId')
    const data = !product ? []
      : root ? everyMessage(thread).filter(m => m.rootMessageId === root)
        : topLevel(thread).map(m => overlay.get(m.id) ?? m)
    const rows = data.map(row => {
      const key = authorSendKeys.get(row.id)
      return key && row.userId === viewer.id && !row.deletedAt ? { ...row, clientMessageId: key } : row
    })
    return ok({ data: rows, meta: pageMeta() })
  }

  function readCardText({ thread, wanted, body, product }) {
    if (!isUuid(thread) || !isUuid(wanted)) return failure(400, 'VALIDATION_ERROR', 'Invalid path parameters')
    if (Buffer.byteLength(body) > 256) return failure(413, 'FST_ERR_CTP_BODY_TOO_LARGE', 'Request body is too large')
    const { value } = parse(body)
    const locale = typeof value?.locale === 'string' ? value.locale.trim() : ''
    if (locale.length > 35 || !localePattern.test(locale) || !sameKeys(value, ['locale'])) {
      return failure(400, 'VALIDATION_ERROR', 'Invalid locale')
    }
    if (!product || !threads.has(thread)) return failure(404, 'THREAD_NOT_FOUND', 'Thread not found')
    const message = find(thread, wanted)
    if (!message) return failure(404, 'MESSAGE_NOT_FOUND', 'Message not found')
    const language = locale.toLowerCase().split('-')[0]
    const selectedLanguage = cardTextLanguages.has(language) ? language : 'en'
    const text = message.role !== 'assistant' || message.deletedAt ? null : cardText?.(message, selectedLanguage) ?? null
    return ok({ data: { text } })
  }

  // ── DeepWater ──────────────────────────────────────────────────────────────

  // A run view is a brief without the planner's side of it (DeepWaterResearchRunViewSchema).
  const BRIEF_ONLY = ['revision', 'pillars', 'lockedSettings', 'ready', 'openQuestions', 'analysis', 'messages',
    'plannerTurn', 'pendingAction', 'planner']
  const run = brief => Object.fromEntries(Object.entries(brief).filter(([key]) => !BRIEF_ONLY.includes(key)))
  let transcriptCount = 0
  const line = () => id('66666666', ++transcriptCount)

  const readiness = product => ({ state: product ? 'ready' : 'team_off', viewerCanChangeTeam: product })
  const productRow = product => ({
    capabilities: [], category: 'research', id: '90000000-0000-4000-8000-000000000001', name: 'DeepWater',
    research: readiness(product), slug: 'deep-water', summary: 'Deep research, agreed first.',
    surfaces: [], teamEnablement: { enabled: product, teamId: viewer.teamId },
  })

  function openBrief({ body, product }) {
    const parsed = parse(body)
    const input = parsed.value
    if (parsed.error || typeof input !== 'object' || input === null || Array.isArray(input)
      || !sameKeys(input, ['actionId', 'origin', 'topic', 'context', 'pillars', 'settings'])
      || !isUuid(input.actionId) || typeof input.topic !== 'string'
      || input.topic.trim().length < TOPIC_MIN || input.topic.trim().length > TOPIC_MAX
      || typeof input.origin !== 'object' || input.origin === null) {
      return failure(400, 'VALIDATION_ERROR', 'Invalid request')
    }
    if (!product) {
      return failure(409, 'DEEP_WATER_NOT_READY', 'DeepWater is turned off for this team. A team owner can turn it on.',
        { reason: 'team_off' })
    }
    const origin = input.origin
    if (origin.kind === 'thread') {
      const thread = threads.get(origin.threadId)
      if (!sameKeys(origin, ['kind', 'channelId', 'threadId', 'rootMessageId']) || !isUuid(origin.channelId)
        || !isUuid(origin.threadId) || (origin.rootMessageId !== undefined && !isUuid(origin.rootMessageId))) {
        return failure(400, 'VALIDATION_ERROR', 'Invalid request')
      }
      if (!thread || thread.channelId !== origin.channelId) {
        return failure(403, 'DEEP_WATER_BRIEF_THREAD_FORBIDDEN', 'DeepWater research cannot start in this conversation.')
      }
    } else if (origin.kind !== 'personal') {
      return failure(400, 'VALIDATION_ERROR', 'Invalid request')
    }
    const replay = opened.get(input.actionId)
    if (replay) return ok({ data: briefs.get(replay) })
    runCount += 1
    const created = now().toISOString()
    const topic = input.topic.trim()
    const brief = {
      id: runId(runCount), status: 'drafting', topic, title: null, pillarCount: 3, settings: defaultSettings(),
      origin: { kind: 'person', agentId: null, channelId: origin.channelId ?? null, threadId: origin.threadId ?? null,
        rootMessageId: origin.rootMessageId ?? null, cardMessageId: null },
      requestedByUserId: viewer.id, createdAt: created, startedAt: null, completedAt: null, sourceCount: null,
      report: null, reportKind: null, truncated: false, artifacts: null, publicUrl: null, failure: null,
      cancelFailure: null, delivery: { state: 'pending', blockedReason: null }, progress: null, stages: null,
      outputTier: 'full', summary: null,
      viewer: { canCancel: true, canEdit: true, canRetryDelivery: false, canStart: true },
      // The planner has answered by the time the plan is read: the fixture settles its first turn at once.
      revision: 2, pillars: ['Background and definitions', 'Current evidence', 'Open questions and risks'],
      lockedSettings: [], ready: true, openQuestions: [],
      analysis: { approach: 'Read recent sources, compare them and say where they disagree.', complexity: 'medium',
        sourceTypes: ['Reports', 'Primary data'], caveats: ['Sources of mixed age.'], recommendedDepth: 'standard',
        dataFreshness: 'Mostly the last five years', estimatedReliability: 'Good' },
      messages: [
        { id: line(), author: { kind: 'person', userId: viewer.id }, content: topic, createdAt: created },
        { id: line(), author: { kind: 'planner' }, createdAt: created,
          content: 'I would cover **background**, **current evidence** and **open questions**. Start when the plan looks right.' },
      ],
      plannerTurn: { status: 'idle' }, pendingAction: null,
      planner: { displayName: 'DeepWater’s research planner', iconUrl: null },
    }
    briefs.set(brief.id, brief)
    opened.set(input.actionId, brief.id)
    return ok({ data: brief }, 202)
  }

  function researchRoute({ method, pathname, body, product }) {
    if (method === 'GET' && pathname === RUNS) {
      const items = product ? [...briefs.values()].reverse().map(run) : []
      return ok({ data: { items }, meta: pageMeta() })
    }
    if (method === 'POST' && pathname === RUNS) return openBrief({ body, product })
    const match = new RegExp('^' + RUNS + '/([^/]+)(/brief|/messages|/start)?$').exec(pathname)
    if (!match) return null
    const [, wanted, tail] = match
    const brief = product ? briefs.get(wanted) : undefined
    if (!brief) return failure(404, 'DEEP_WATER_RESEARCH_NOT_FOUND', 'Research not found')
    if (method === 'GET') return ok({ data: tail === '/brief' ? brief : run(brief) })
    if (method !== 'POST' || !tail || tail === '/brief') return null
    const parsed = parse(body)
    const input = parsed.value
    if (parsed.error || typeof input !== 'object' || input === null || !isUuid(input.actionId)) {
      return failure(400, 'VALIDATION_ERROR', 'Invalid request')
    }
    if (brief.status !== 'drafting') {
      return failure(409, 'DEEP_WATER_BRIEF_NOT_EDITABLE',
        'Only the person who opened this brief can change it, and only while it is being agreed.')
    }
    if (tail === '/messages') {
      if (!sameKeys(input, ['actionId', 'message', 'baseRevision', 'pillars', 'settings'])
        || typeof input.message !== 'string' || input.message.trim().length < 1) {
        return failure(400, 'VALIDATION_ERROR', 'Invalid request')
      }
      if (input.baseRevision !== undefined && input.baseRevision !== brief.revision) {
        return failure(409, 'DEEP_WATER_BRIEF_REVISION_CONFLICT',
          'The brief changed while you were editing it. Check the latest version, then try again.',
          { currentRevision: brief.revision })
      }
      const at = now().toISOString()
      const next = { ...brief, revision: brief.revision + 2, ready: true,
        ...(input.pillars ? { pillars: input.pillars, pillarCount: input.pillars.length } : {}),
        messages: [...brief.messages,
          { id: line(), author: { kind: 'person', userId: viewer.id }, content: input.message.trim(), createdAt: at },
          { id: line(), author: { kind: 'planner' }, createdAt: at,
            content: 'Thanks. The plan now reflects that.' }] }
      briefs.set(brief.id, next)
      return ok({ data: next }, 202)
    }
    // /start: the brief is launched at the revision the person was looking at.
    if (!sameKeys(input, ['actionId', 'revision', 'pillars', 'settings', 'public', 'outputTier'])
      || !Number.isSafeInteger(input.revision) || input.revision < 0) {
      return failure(400, 'VALIDATION_ERROR', 'Invalid request')
    }
    if (input.revision !== brief.revision) {
      return failure(409, 'DEEP_WATER_BRIEF_REVISION_CONFLICT',
        'The brief changed while you were editing it. Check the latest version, then try again.',
        { currentRevision: brief.revision })
    }
    const started = { ...brief, status: 'running', startedAt: now().toISOString(), outputTier: input.outputTier ?? 'full',
      viewer: { ...noViewer, canCancel: true } }
    briefs.set(brief.id, started)
    return ok({ data: run(started) }, 202)
  }

  /**
   * One request: the answer to send, or `null` when this module has nothing to say about the path and
   * the caller's other routes apply.
   */
  const handle = ({ method, pathname, query = new URLSearchParams(), body = '', headers = {}, product }) => {
    if (method === 'GET' && pathname === '/api/v1/integrations/products') return ok({ data: [productRow(product)] })
    const availability = new RegExp('^/api/v1/agents/([^/]+)/availability$').exec(pathname)
    if (availability && method === 'GET' && product && Object.hasOwn(AVAILABILITY, availability[1])) {
      const [state, reason] = AVAILABILITY[availability[1]]
      const at = now()
      return ok({ data: { availability: state, reason, revision: 1, serverTime: at.toISOString(),
        validUntil: new Date(at.getTime() + 60_000).toISOString() } })
    }
    if (pathname === RUNS || pathname.startsWith(RUNS + '/')) return researchRoute({ method, pathname, body, product })
    const one = /^\/api\/v1\/messaging\/threads\/([^/]+)\/messages(?:\/([^/]+)(\/card-text)?)?$/.exec(pathname)
    if (!one) return null
    const [, thread, wanted, cardTextPath] = one
    if (cardTextPath) return method === 'POST' ? readCardText({ thread, wanted, body, product }) : null
    if (!wanted) {
      if (method === 'POST') return createMessage({ thread, body, headers, product })
      if (method === 'GET') return listMessages({ thread, query, product })
      return null
    }
    if (method !== 'GET' || !threads.has(thread)) return null
    const found = product ? find(thread, wanted) : undefined
    return found ? ok({ data: { message: found } }) : null
  }

  return { handle, researchCount: () => briefs.size, postedCount: () => messageCount }
}

/**
 * The demo's chat: the viewer is the Product team's person, the writable threads are Watercooler, General and the
 * CTO's room with its conversations (the only threads with an agent, so the only place Set goal works),
 * and `seeds` (`Map<threadId, message[]>`) are the messages that exist before anyone writes.
 */
export function createSidebarChat({ seeds, now }) {
  const rooms = [ids.watercooler, ids.general].map(roomId => channels.find(item => item.id === roomId))
  const cto = channels.find(item => item.id === ids.ctoDm)
  const agentThread = { channelId: cto.id, agentIds: [ids.cto] }
  const previewSeeds = new Map(seeds)
  const futureThread = futureCardMessage.threadId
  previewSeeds.set(futureThread, [...(previewSeeds.get(futureThread) ?? []), futureCardMessage])
  return createNativeChatDemo({
    viewer: { id: me.user.id, displayName: me.user.displayName, teamId: ids.team },
    threads: new Map([
      ...rooms.map(room => [room.defaultThreadId, { channelId: room.id, agentIds: [] }]),
      [cto.defaultThreadId, agentThread],
      ...Array.from({ length: 20 }, (_, index) => [conversationId(ids.cto, index), agentThread]),
    ]),
    seeds: previewSeeds,
    cardText: futureCardText,
    now,
  })
}

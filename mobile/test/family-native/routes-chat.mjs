// Chats and helpers: rooms and one-to-one conversations, their messages, what is waiting for
// the person, the family's helpers and the shelf they are taken on from.
import { SHELF, now, stamp } from './households.mjs'
import { Answer, Refusal, found, isParent, made, nothing, on, paged, parentsOnly } from './routing.mjs'

/** A room as one person sees it (`GET /api/v1/messaging/channels`). */
function channel(home, room, asker) {
  const { members, helpers, unread, madeBy, ...row } = room
  const others = [...members].filter((key) => key !== asker.key).map((key) => home.people[key]).filter(Boolean)
  const direct = row.type === 'dm' && !row.isGroupDm && helpers.size === 0 && !row.systemChannelType && others.length === 1
  const manages = row.type === 'standard' ? isParent(asker) || madeBy === asker.id : true
  return {
    ...row, label: direct ? others[0].displayName : row.label, dmUserId: direct ? others[0].id : null,
    unreadCount: unread[asker.key] ?? 0, viewerIsMember: members.has(asker.key), viewerCanConfigureAnnouncements: false,
    viewerCanManage: manages, viewerCanManageAgents: row.type === 'standard' && manages,
    startWithLatestConversation: false, personalAssistantPresences: [], updatedAt: row.lastMessageAt ?? row.createdAt,
  }
}

const visible = (home, asker) => home.rooms.filter((room) => room.members.has(asker.key) || room.visibility === 'public')
const room = (ctx) => found(visible(ctx.home, ctx.asker).find((row) => row.id === ctx.params.channel), 'CHANNEL_NOT_FOUND')
function threadRoom(ctx) {
  return found(visible(ctx.home, ctx.asker).find((row) => row.defaultThreadId === ctx.params.thread), 'THREAD_NOT_FOUND')
}

on('GET /api/v1/messaging/channels', ({ home, asker }) => visible(home, asker).map((row) => channel(home, row, asker)))
on('GET /api/v1/messaging/channels/:channel', (ctx) => ({
  access: 'full', channel: channel(ctx.home, room(ctx), ctx.asker), viewerIsMember: room(ctx).members.has(ctx.key),
}))
on('POST /api/v1/messaging/channels', ({ home, asker, body }) => {
  if (body.projectId !== home.project || body.teamId !== home.team) throw new Refusal(400, 'VALIDATION_ERROR')
  const row = home.room(body.label, [asker.key], { type: 'standard', slug: body.label, visibility: body.visibility, madeBy: asker.id })
  return made(channel(home, row, asker))
})
on('PATCH /api/v1/messaging/channels/:channel', (ctx) => {
  const row = room(ctx)
  if ('topic' in ctx.body) row.topic = ctx.body.topic || null
  return channel(ctx.home, row, ctx.asker)
})
on('POST /api/v1/messaging/channels/:channel/members', (ctx) => {
  const person = found(Object.values(ctx.home.people).find((row) => row.id === ctx.body.userId), 'USER_NOT_FOUND')
  room(ctx).members.add(person.key)
  return nothing()
})
on('DELETE /api/v1/messaging/channels/:channel/members/:user', (ctx) => {
  const person = found(Object.values(ctx.home.people).find((row) => row.id === ctx.params.user), 'USER_NOT_FOUND')
  room(ctx).members.delete(person.key)
  return nothing()
})

/** The chat of exactly these people and helpers, made when there is none. */
function conversation(home, asker, people, helpers) {
  const keys = new Set([asker.key, ...people.map((row) => row.key)])
  const same = (left, right) => left.size === right.size && [...left].every((item) => right.has(item))
  const known = home.rooms.find((row) => row.type === 'dm' && !row.systemChannelType && same(row.members, keys)
    && same(row.helpers, new Set(helpers.map((row) => row.id))))
  if (known) return known
  const label = helpers[0]?.name ?? people[0]?.displayName ?? asker.displayName
  return home.room(label, [...keys], { helpers: helpers.map((row) => row.id), isGroupDm: people.length + helpers.length > 1, madeBy: asker.id })
}
on('POST /api/v1/messaging/channels/conversations', ({ home, asker, body }) => {
  const people = body.userIds.map((id) => found(Object.values(home.people).find((row) => row.id === id), 'USER_NOT_FOUND'))
  const helpers = body.agentIds.map((id) => found(home.helpers.find((row) => row.id === id), 'AGENT_NOT_FOUND'))
  if (people.length + helpers.length === 0) throw new Refusal(400, 'VALIDATION_ERROR')
  return channel(home, conversation(home, asker, people, helpers), asker)
})
on('POST /api/v1/messaging/dm/:user', ({ home, asker, params }) => {
  const person = found(Object.values(home.people).find((row) => row.id === params.user), 'USER_NOT_FOUND')
  return channel(home, conversation(home, asker, [person], []), asker)
})

// The person's own assistant.
function assistant(home, asker, chat) {
  const agent = {
    id: home.assistant.id, name: 'Personal Assistant', role: 'assistant', status: 'idle', agentKind: 'personal_assistant',
    systemManaged: true, visibility: 'team', surfacePolicy: 'dm_only', parentAgentId: null, dmAddressable: true,
    memberConversations: true, channelIds: chat ? [chat.id] : [],
  }
  if (!chat) return { agent, channel: null, instance: null, thread: null, configSummary: null }
  return {
    agent, channel: channel(home, chat, asker), instance: null,
    thread: { id: chat.defaultThreadId, channelId: chat.id, title: 'General' },
    configSummary: { agentId: agent.id, toolIds: [], updatedAt: chat.createdAt },
  }
}
on('GET /api/v1/messaging/personal-assistant', ({ home, asker }) => assistant(home, asker, home.assistant.rooms[asker.key]))
on('POST /api/v1/messaging/personal-assistant/bootstrap', ({ home, asker }) => assistant(home, asker, home.assistantRoom(asker)))

// Messages. A helper answers a moment after it is spoken to, so a chat reads like one.
const ANSWERS = {
  basil: 'On it. I will add what is missing to the shopping list.',
  digit: 'Good question. What do you think the first step is?',
  tick: 'Noted. I will remind whoever it belongs to.',
}
function answer(ctx, chat) {
  const helper = ctx.home.helpers.find((row) => chat.helpers.has(row.id))
  const author = helper?.id ?? (chat.systemChannelType === 'personal_assistant' ? ctx.home.assistant.id : null)
  if (!author) return
  setTimeout(() => {
    ctx.home.say(chat, 0, ANSWERS[helper?.recruitKey] ?? 'I can help with that. Tell me a little more.', author)
    ctx.world.emit(chat.defaultThreadId, 'message.created')
  }, 700)
}
on('GET /api/v1/messaging/threads/:thread/messages', (ctx) => paged(ctx.home.messages[threadRoom(ctx).defaultThreadId]))
on('GET /api/v1/messaging/threads/:thread/messages/:message', (ctx) => ({
  message: found(ctx.home.messages[threadRoom(ctx).defaultThreadId].find((row) => row.id === ctx.params.message)),
}))
on('POST /api/v1/messaging/threads/:thread/messages', (ctx) => {
  const chat = threadRoom(ctx)
  const content = String(ctx.body.content ?? '')
  const files = ctx.body.attachmentIds ?? []
  if (!content.trim() && files.length === 0) throw new Refusal(400, 'VALIDATION_ERROR')
  const message = Object.assign(ctx.home.say(chat, 0, content, ctx.asker), { attachmentCount: files.length })
  ctx.home.sent.push({ room: chat.label, content, by: ctx.key, attachments: files.length })
  for (const key of chat.members) if (key !== ctx.key) chat.unread[key] = (chat.unread[key] ?? 0) + 1
  ctx.world.emit(chat.defaultThreadId, 'message.created')
  answer(ctx, chat)
  return made({ message })
})
on('POST /api/v1/messaging/threads/:thread/read', (ctx) => {
  threadRoom(ctx).unread[ctx.key] = 0
  return { read: true }
})
on('GET /api/v1/messaging/threads/:thread/thinking', () => ({ runs: [] }))
on('GET /api/v1/messaging/threads/:thread/stream', (ctx) => new Answer({ stream: threadRoom(ctx).defaultThreadId }))
on('GET /api/v1/messaging/events/stream', () => new Answer({ stream: '*' }))
on('GET /api/v1/messaging/voice/capability', () => ({ available: false }))
on('GET /api/v1/identity/channels/:channel/supervision', (ctx) => {
  const chat = room(ctx)
  const withHelper = chat.helpers.size > 0 || Boolean(chat.systemChannelType)
  const rules = (ctx.home.rules[ctx.asker.id] ?? []).length + ctx.home.rulesForAll.length
  return { readableBySupervisors: ctx.asker.supervised && withHelper, guidanceForYou: ctx.asker.supervised && withHelper && rules > 0 }
})

// What is waiting for the person.
const waiting = (ctx) => (ctx.home.alerts[ctx.asker.id] ?? []).filter((row) => !row.readAt)
on('GET /api/v1/messaging/alerts', (ctx) => paged(waiting(ctx)))
on('GET /api/v1/messaging/alerts/summary', (ctx) => ({
  assignedWork: { projects: {}, total: 0, versions: {} }, knowledge: { projects: {}, total: 0, versions: {} },
  unreadCount: waiting(ctx).length,
}))
on('POST /api/v1/messaging/alerts/read', (ctx) => {
  const ids = ctx.body.ids ?? []
  if (ids.length === 0 && ctx.body.all !== true) throw new Refusal(400, 'VALIDATION_ERROR')
  const read = waiting(ctx).filter((row) => ctx.body.all === true || ids.includes(row.id))
  for (const row of read) row.readAt = stamp(now())
  return { updated: read.length }
})

// Helpers. A child sees the helpers a parent has let them talk to.
function helper(home, row) {
  return { ...row, channelIds: home.rooms.filter((chat) => chat.helpers.has(row.id)).map((chat) => chat.id) }
}
function helpersFor(home, asker) {
  const mine = asker.supervised ? home.helpers.filter((row) => (home.allowed[asker.id] ?? []).includes(row.id)) : home.helpers
  return mine.map((row) => helper(home, row))
}
on('GET /api/v1/agents', ({ home, asker, query }) => {
  const all = helpersFor(home, asker)
  return query.get('scope') === 'all' ? [...all, assistant(home, asker, home.assistant.rooms[asker.key]).agent] : all
})
const hired = (ctx) => found(ctx.home.helpers.find((row) => row.id === ctx.params.agent), 'AGENT_NOT_FOUND')
on('PUT /api/v1/agents/:agent', (ctx) => {
  parentsOnly(ctx)
  const name = String(ctx.body.name ?? '').trim()
  if (!name) throw new Refusal(400, 'VALIDATION_ERROR')
  return helper(ctx.home, Object.assign(hired(ctx), { name }))
})
on('DELETE /api/v1/agents/:agent', (ctx) => {
  parentsOnly(ctx)
  const gone = hired(ctx)
  ctx.home.helpers.splice(ctx.home.helpers.indexOf(gone), 1)
  // Its own chats go with it; a room it was in stays.
  ctx.home.rooms = ctx.home.rooms.filter((chat) => !(chat.type === 'dm' && chat.helpers.size === 1 && chat.helpers.has(gone.id)))
  for (const chat of ctx.home.rooms) chat.helpers.delete(gone.id)
  return { deleted: true }
})
on('POST /api/v1/agents/:agent/bindings', (ctx) => {
  const chat = found(visible(ctx.home, ctx.asker).find((row) => row.id === ctx.body.channelId), 'CHANNEL_NOT_FOUND')
  chat.helpers.add(hired(ctx).id)
  return made({ agentId: ctx.params.agent, channelId: chat.id })
})

// The shelf.
on('GET /api/v1/agents/recruits', ({ home, asker }) => ({
  recruits: SHELF.map((listing) => {
    const taken = home.helpers.find((row) => row.recruitKey === listing.key)
    return {
      access: listing.access.map((access) => ({ access, canGrant: isParent(asker) })), available: true,
      canHire: isParent(asker), hiredAgentId: taken?.id ?? null, agentCount: taken ? 1 : 0, key: listing.key, listing: null,
      minimumAge: listing.minimumAge, offeredTo: listing.offeredTo, portrait: null, skillReview: null,
    }
  }),
}))
function setup(home, agent) {
  const listing = SHELF.find((row) => row.key === agent.recruitKey)
  return {
    items: (listing?.access ?? []).map((access) => ({ access, canAct: true, done: home.access[agent.id].has(access), kind: 'access' })),
    recruitKey: agent.recruitKey,
  }
}
on('POST /api/v1/agents/recruits/:key/hire', (ctx) => {
  parentsOnly(ctx)
  const listing = found(SHELF.find((row) => row.key === ctx.params.key), 'RECRUIT_NOT_FOUND')
  if (ctx.home.helpers.some((row) => row.recruitKey === listing.key)) throw new Refusal(409, 'RECRUIT_ALREADY_HIRED')
  const agent = ctx.home.hire(listing.key, ctx.asker)
  for (const access of ctx.body.access ?? []) if (listing.access.includes(access)) ctx.home.access[agent.id].add(access)
  return made({ agentId: agent.id, created: true, name: agent.name, setup: setup(ctx.home, agent) })
})
on('GET /api/v1/agents/recruits/agents/:agent/setup', (ctx) => setup(ctx.home, hired(ctx)))
on('PUT /api/v1/agents/recruits/agents/:agent/access/:kind', (ctx) => {
  parentsOnly(ctx)
  const granted = ctx.home.access[hired(ctx).id]
  if (ctx.body.enabled) granted.add(ctx.params.kind)
  else granted.delete(ctx.params.kind)
  return setup(ctx.home, hired(ctx))
})
// Whether a helper is told about new email, for the person who asks.
const finds = (ctx) => ({ subscribed: ctx.home.finds[hired(ctx).id + ctx.asker.id] === true, unavailable: null })
on('GET /api/v1/comms/agents/:agent/email-subscription', finds)
on('PUT /api/v1/comms/agents/:agent/email-subscription', (ctx) => {
  ctx.home.finds[hired(ctx).id + ctx.asker.id] = ctx.body.subscribed === true
  return finds(ctx)
})

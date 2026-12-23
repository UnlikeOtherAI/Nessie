// A loopback server for the native Nessie Family screens: the Carter family, with the answers the
// real routes give (shapes read from a running Nessie on 2026-12-22). The token names who is asking:
// `parent` (Sarah), `tom` (10 to 12) or `mia` (6 to 7). `GET /__state` returns what it holds;
// `POST /__reset` starts again.
import { createServer } from 'node:http'

const id = (number) => `a0000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const TEAM = id(1)
const PROJECT = id(2)
const people = {
  parent: { id: id(11), displayName: 'Sarah Carter', roleIds: ['owner'], supervised: false, ageBand: null, colour: '#7c3aed' },
  jo: { id: id(12), displayName: 'Jo Carter', roleIds: ['member'], supervised: false, ageBand: null, colour: '#0f766e' },
  tom: { id: id(13), displayName: 'Tom Carter', roleIds: ['member'], supervised: true, ageBand: '10-12', colour: '#b45309' },
  mia: { id: id(14), displayName: 'Mia Carter', roleIds: ['member'], supervised: true, ageBand: '6-7', colour: '#be185d' },
}
const BASIL = id(21)
const ASSISTANT = id(22)
const rooms = { family: id(31), jo: id(32), trip: id(33), basil: id(34), assistant: id(35) }
const threads = { family: id(41), jo: id(42), trip: id(43), basil: id(44), assistant: id(45) }
const lists = { shopping: id(51), toDo: id(52), trip: id(53) }
const FAMILY_CALENDAR = id(61)

const DAY = 24 * 60 * 60 * 1000
const now = () => new Date()
const stamp = (date) => date.toISOString()
/** A local time on a day counted from today (0 is today), so the next seven days always hold the same things. */
function at(day, hour = 0, minute = 0) {
  const date = now()
  date.setDate(date.getDate() + day)
  date.setHours(hour, minute, 0, 0)
  return date
}
/** A moment so many minutes from now: what a young child's day calls "Now" and "Next". */
const fromNow = (minutes) => new Date(Date.now() + minutes * 60 * 1000)
const ago = (minutes) => stamp(fromNow(-minutes))

let boards, tasks, events, calendars, sent, next

function columns(board) {
  return [
    { id: `${board}-open`, name: 'To do', category: 'todo', position: 0 },
    { id: `${board}-done`, name: 'Done', category: 'done', position: 1 },
  ]
}

function board(boardId, name, position, isDefault, made) {
  return { id: boardId, name, position, isDefault, columns: columns(boardId), createdAt: made, archivedAt: null }
}

function task(boardId, title, more = {}) {
  next += 1
  const done = more.done === true
  return {
    id: id(1000 + next), boardId, projectId: PROJECT, columnId: `${boardId}-${done ? 'done' : 'open'}`, position: null,
    status: done ? 'done' : 'todo', title, detail: more.detail ?? null, dueDate: more.due ?? null,
    assigneeUserId: more.who ?? null, archivedAt: null, createdAt: ago(600 - next), updatedAt: ago(300 - next),
  }
}

function event(title, start, end, more = {}) {
  next += 1
  return {
    id: id(2000 + next), title, start: stamp(start), end: stamp(end), allDay: more.allDay === true,
    location: more.location ?? null, notes: more.notes ?? null, away: false,
    everyone: !more.people, attendees: more.people ?? [],
  }
}

function reset() {
  next = 0
  sent = []
  boards = [
    board(lists.toDo, 'To do', 0, true, '2026-11-02T09:00:00.000Z'),
    board(lists.shopping, 'Shopping', 1, false, '2026-11-02T09:00:01.000Z'),
    board(lists.trip, 'Skiing trip', 2, false, '2026-12-01T18:30:00.000Z'),
  ]
  tasks = [
    task(lists.shopping, 'Milk'),
    task(lists.shopping, 'Porridge oats'),
    task(lists.shopping, 'Clementines', { detail: 'The small sweet ones, two nets.' }),
    task(lists.shopping, 'Wrapping paper', { who: people.jo.id }),
    task(lists.shopping, 'Bread', { done: true }),
    task(lists.toDo, 'Book the dentist', { who: people.parent.id, due: stamp(at(1, 0)) }),
    task(lists.toDo, 'Tidy your room', { who: people.tom.id, due: stamp(at(0, 17)) }),
    task(lists.toDo, 'Feed the fish', { who: people.mia.id, due: stamp(at(0, 0)) }),
    task(lists.toDo, 'Return library books', { due: stamp(at(-2, 0)) }),
    task(lists.toDo, 'Post the cards', { done: true, who: people.jo.id }),
    task(lists.trip, 'Wax the skis'),
    task(lists.trip, 'Find the passports', { who: people.parent.id }),
  ]
  calendars = [{ id: FAMILY_CALENDAR, kind: 'team', name: 'Carter family', mine: false, canChange: true }]
  events = [
    // On now and next whenever the walk runs, so a young child's day always has both.
    event('Piano lesson', fromNow(-20), fromNow(25), { people: [people.mia.id], location: 'Music school' }),
    event('Tea together', fromNow(50), fromNow(110)),
    // Two things at once for Tom.
    event('Football', at(0, 16), at(0, 17, 30), { people: [people.tom.id], location: 'School field' }),
    event('Tom’s dentist', at(0, 17), at(0, 17, 30), { people: [people.tom.id] }),
    event('Swimming lesson', at(1, 10), at(1, 11), { people: [people.mia.id], location: 'Leisure centre' }),
    event('Parents’ evening', at(1, 18), at(1, 19, 30), { people: [people.parent.id, people.jo.id] }),
    event('Grandma visits', at(2), at(4), { allDay: true, notes: 'She arrives on the 11:40 train.' }),
    event('Film night', at(3, 19), at(3, 21)),
  ]
}

function channel(key, more) {
  return {
    id: rooms[key], label: key, type: 'dm', systemChannelType: null, dmUserId: null, isGroupDm: false,
    visibility: 'private', scope: 'team', projectId: null, teamName: 'Carter family', defaultThreadId: threads[key],
    unreadCount: 0, lastMessageAt: null, topic: null, archivedAt: null, viewerIsMember: true,
    createdAt: '2026-11-02T09:00:00.000Z', ...more,
  }
}

function channelsFor(person) {
  const all = [
    channel('family', {
      label: 'general', type: 'standard', visibility: 'public', projectId: PROJECT, unreadCount: person === 'parent' ? 2 : 0,
      lastMessageAt: ago(12),
    }),
    channel('trip', { label: 'trip', type: 'standard', topic: 'Skiing trip', lastMessageAt: ago(95) }),
    channel('basil', { label: 'Basil', lastMessageAt: ago(240) }),
    channel('assistant', { label: 'Nessie', systemChannelType: 'personal_assistant', lastMessageAt: ago(1500) }),
  ]
  if (person === 'parent') all.push(channel('jo', { label: 'Jo Carter', dmUserId: people.jo.id, unreadCount: 1, lastMessageAt: ago(40) }))
  // A child is not in the grown-ups' planning room.
  return people[person].supervised ? all.filter((row) => row.id !== rooms.trip) : all
}

function message(number, minutes, content, author) {
  const agent = typeof author === 'string'
  return {
    id: id(3000 + number), role: agent ? 'assistant' : 'user', content, createdAt: ago(minutes), rootMessageId: null,
    deletedAt: null, attachmentCount: 0, userId: agent ? null : author.id, agentId: agent ? author : null,
    author: agent ? null : { id: author.id, displayName: author.displayName },
  }
}

function messages(thread) {
  if (thread === threads.family) return [
    message(1, 30, 'Who is collecting Mia from piano on Wednesday?', people.parent),
    message(2, 12, 'I can, I finish at three.', people.jo),
  ]
  if (thread === threads.jo) return [message(3, 40, 'Did you find the **passports**?', people.jo)]
  if (thread === threads.trip) return [message(4, 95, 'Skis are booked for the 27th.', people.parent)]
  if (thread === threads.basil) return [message(5, 240, 'Lentil soup tonight: you have everything but the bread.', BASIL)]
  return []
}

function week() {
  const roster = Object.values(people)
  return {
    from: stamp(at(0)), to: stamp(at(7)),
    roster: roster.map((row) => ({ userId: row.id, displayName: row.displayName, colour: row.colour })),
    people: roster.map((row) => ({
      userId: row.id, displayName: row.displayName, sharing: 'details', calendar: 'not_connected', events: [], connections: [],
    })),
    items: tasks.filter((row) => row.dueDate && !row.archivedAt).map((row) => ({
      id: row.id, title: row.title, due: row.dueDate, assigneeUserId: row.assigneeUserId, done: row.status === 'done',
    })),
    calendars: calendars.map((row) => ({ ...row, events })),
  }
}

class Refusal extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
  }
}

function found(row) {
  if (!row) throw new Refusal(404, 'NOT_FOUND')
  return row
}

function taskRoute(method, [taskId, action], body, asker) {
  if (taskId === 'assignees') return Object.values(people).map(({ id: userId, displayName, colour }) => ({ id: userId, displayName, colour }))
  if (taskId === 'archive-done') {
    for (const row of tasks) if (row.boardId === body.boardId && row.status === 'done') row.archivedAt = stamp(now())
    return { archived: true }
  }
  if (!taskId) {
    const made = task(body.boardId, body.title)
    Object.assign(made, { createdAt: stamp(now()), updatedAt: stamp(now()), createdByUserId: asker.id })
    tasks.push(made)
    return made
  }
  const row = found(tasks.find((item) => item.id === taskId))
  if (action === 'attachments') return { attachments: [] }
  if (action === 'move') {
    const done = body.columnId.endsWith('-done')
    Object.assign(row, { columnId: body.columnId, status: done ? 'done' : 'todo' })
  } else if (action === 'assign') {
    row.assigneeUserId = body.assigneeUserId
  } else if (method === 'PATCH') {
    Object.assign(row, body)
  }
  if (method !== 'GET') row.updatedAt = stamp(now())
  return row
}

function boardRoute(method, [boardId, action], body) {
  if (!boardId && method === 'GET') return boards
  if (!boardId) {
    next += 1
    const made = board(id(4000 + next), body.name, boards.length, false, stamp(now()))
    boards.push(made)
    return made
  }
  const row = found(boards.find((item) => item.id === boardId && !item.archivedAt))
  if (action === 'tasks') return { tasks: tasks.filter((item) => item.boardId === boardId) }
  if (action === 'remove') {
    row.archivedAt = stamp(now())
    return { removed: true }
  }
  if (method === 'PATCH') row.name = body.name
  return row
}

function calendarRoute(method, parts, body) {
  if (parts[0] === 'events') {
    const index = events.findIndex((row) => row.id === parts[1])
    if (index < 0) throw new Refusal(404, 'NOT_FOUND')
    if (method === 'DELETE') return events.splice(index, 1)[0]
    events[index] = { ...events[index], location: null, notes: null, ...body }
    return events[index]
  }
  if (!parts[0]) {
    calendars = [{ id: FAMILY_CALENDAR, kind: 'team', name: body.name, mine: false, canChange: true }]
    return calendars[0]
  }
  const made = event(body.title, new Date(body.start), new Date(body.end), { allDay: body.allDay })
  Object.assign(made, body)
  events.push(made)
  return made
}

function respond(method, path, body, person) {
  if (path === '/__reset') reset()
  if (path.startsWith('/__')) return { boards, tasks, events, sent }
  const asker = found(people[person])
  if (path === '/api/auth/me') return {
    user: { id: asker.id, displayName: asker.displayName, roleIds: asker.roleIds },
    context: { teamId: TEAM, organizationId: id(3), teamInterface: 'family', supervised: asker.supervised, ageBand: asker.ageBand },
  }
  const route = path.replace('/api/v1/', '').split('/')
  const rest = route.slice(1).join('/')
  if (route[0] === 'identity' && rest === 'users') return Object.entries(people).map(([key, row]) => ({
    id: row.id, displayName: row.displayName,
    channelIds: [rooms.family, ...(row.supervised ? [] : [rooms.trip]), ...(key === 'jo' ? [rooms.jo] : [])],
  }))
  if (route[0] === 'agents' && rest === 'recruits') return { recruits: [{ key: 'basil', hiredAgentId: BASIL }] }
  if (route[0] === 'agents') return [
    { id: BASIL, name: 'Basil', channelIds: [rooms.basil] },
    { id: ASSISTANT, name: 'Nessie', channelIds: [rooms.assistant] },
  ]
  if (route[0] === 'messaging') {
    if (rest === 'channels') return channelsFor(person)
    if (rest === 'personal-assistant') return {
      agent: { id: ASSISTANT }, channel: { id: rooms.assistant, defaultThreadId: threads.assistant }, thread: { id: threads.assistant },
    }
    if (route[1] === 'threads' && route[3] === 'messages' && method === 'GET') return messages(route[2])
    if (route[1] === 'threads' && route[3] === 'messages') {
      sent.push({ thread: route[2], ...body })
      return { message: { id: id(5000 + sent.length) } }
    }
    if (rest === 'channels/conversations') return { id: rooms.basil, defaultThreadId: threads.basil }
  }
  if (route[0] === 'tasks' && route[1] === 'projects' && route[2] === PROJECT && route[3] === 'boards') {
    return boardRoute(method, route.slice(4), body)
  }
  if (route[0] === 'tasks') return taskRoute(method, route.slice(1), body, asker)
  if (route[0] === 'comms' && rest === 'providers') return { providers: [{ provider: 'google', available: true }] }
  if (route[0] === 'comms' && rest === 'calendar/team-week') return week()
  if (route[0] === 'comms' && route[1] === 'calendars') return calendarRoute(method, route.slice(2), body)
  throw new Refusal(404, 'NOT_FOUND')
}

/** The reader's own row is marked, as the real routes mark it. */
function marked(reply, asker) {
  if (!reply?.roster) return reply
  const self = (row) => ({ ...row, self: row.userId === asker })
  return { ...reply, roster: reply.roster.map(self), people: reply.people.map(self) }
}

reset()
const server = createServer(async (request, response) => {
  let text = ''
  for await (const part of request) text += part
  const path = request.url.split('?')[0]
  const person = (request.headers.authorization ?? '').replace('Bearer ', '')
  let status = 200
  let reply
  try {
    const data = marked(respond(request.method, path, text ? JSON.parse(text) : null, person), people[person]?.id)
    reply = { data, meta: { hasMore: false, nextCursor: null } }
  } catch (error) {
    status = error.status ?? 500
    reply = { error: { code: error.message, message: error.message } }
  }
  if (!path.startsWith('/__')) console.log(request.method, path, person, status)
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(reply))
})
// Port 0 lets the system choose a free one; the line below tells run.sh which.
server.listen(Number(process.env.FAMILY_PORT ?? 6533), '127.0.0.1', () => console.log(`ready ${server.address().port}`))

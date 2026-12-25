// The families the example server holds, in the shapes the real routes answer with (read from a
// running Nessie on 2026-12-23). The Carters are a full household: two grown-ups, a child of ten
// and one of six, lists, a calendar, chats, two helpers, notes and a Safe. A family somebody has
// just made holds its maker, the family chat and the two starting lists, and nothing else.
import { randomUUID } from 'node:crypto'

export const id = (number) => `a0000000-0000-4000-8000-${String(number).padStart(12, '0')}`
export const now = () => new Date()
export const stamp = (date) => date.toISOString()
/** A local time on a day counted from today (0 is today), so the next seven days always hold the same things. */
export function at(day, hour = 0, minute = 0) {
  const date = now()
  date.setDate(date.getDate() + day)
  date.setHours(hour, minute, 0, 0)
  return date
}
/** A moment so many minutes from now: what a young child's day calls "Now" and "Next". */
export const fromNow = (minutes) => new Date(Date.now() + minutes * 60 * 1000)
export const ago = (minutes) => stamp(fromNow(-minutes))

/** What every family can take on from the shelf (`GET /api/v1/agents/recruits`). */
export const SHELF = [
  { key: 'digit', name: 'Digit', role: 'helps children understand their maths homework without doing it for them', minimumAge: 8, offeredTo: 'supervised', access: [] },
  { key: 'lingo', name: 'Lingo', role: 'practises a language in short everyday conversations', minimumAge: 8, offeredTo: 'supervised', access: [] },
  { key: 'atom', name: 'Atom', role: 'explains science homework with things found at home', minimumAge: 8, offeredTo: 'supervised', access: [] },
  { key: 'basil', name: 'Basil', role: "plans the week's meals, keeps the shopping list and fills the basket for a parent to approve", minimumAge: null, offeredTo: 'adults', access: ['lists', 'calendar_read', 'browser'] },
  { key: 'tick', name: 'Tick', role: 'keeps the family to-do list moving and reminds whoever a job belongs to', minimumAge: null, offeredTo: 'adults', access: ['lists', 'calendar_read'] },
  { key: 'clip', name: 'Clip', role: 'reads school and club emails and puts the dates in the family calendar', minimumAge: null, offeredTo: 'adults', access: ['email_read', 'calendar_write'] },
]

function person(number, key, displayName, more = {}) {
  return {
    id: id(number), key, displayName, email: `${key}@carters.example`, uoaSub: `uoa-${key}`, role: 'member',
    supervised: false, ageBand: null, colour: null, ...more,
  }
}

function columns(board) {
  return [
    { id: `${board}-open`, name: 'To do', category: 'todo', position: 0 },
    { id: `${board}-done`, name: 'Done', category: 'done', position: 1 },
  ]
}

/** One family's state, and the builders that add to it. */
export class Household {
  constructor({ team, org, project, name, external }) {
    Object.assign(this, {
      team, org, project, name, external, next: 0, people: {}, boards: [], tasks: [], events: [], rooms: [],
      messages: {}, helpers: [], access: {}, finds: {}, pages: [], spaces: {}, secrets: [], files: {},
      rules: {}, rulesForAll: [], hours: {}, allowed: {}, settings: {}, preferences: {}, alerts: {},
      childChats: {}, memories: {}, invitations: [], connections: {}, avatars: {}, uploads: {}, sent: [], devices: [],
      safeProject: null,
    })
    this.calendars = [{ id: randomUUID(), kind: 'team', name, mine: false, canChange: true }]
    this.assistant = { id: randomUUID(), rooms: {} }
  }

  number() {
    this.next += 1
    return this.next
  }

  board(name, isDefault, made) {
    const boardId = randomUUID()
    const row = { id: boardId, name, position: this.boards.length, isDefault, columns: columns(boardId), createdAt: made, archivedAt: null }
    this.boards.push(row)
    return row
  }

  task(boardId, title, more = {}) {
    const count = this.number()
    const done = more.done === true
    const row = {
      id: randomUUID(), boardId, projectId: this.project, columnId: `${boardId}-${done ? 'done' : 'open'}`, position: null,
      status: done ? 'done' : 'todo', title, detail: more.detail ?? null, dueDate: more.due ?? null,
      assigneeUserId: more.who ?? null, archivedAt: null, createdAt: ago(600 - count), updatedAt: ago(300 - count),
    }
    this.tasks.push(row)
    return row
  }

  event(title, start, end, more = {}) {
    const row = {
      id: randomUUID(), title, start: stamp(start), end: stamp(end), allDay: more.allDay === true,
      location: more.location ?? null, notes: more.notes ?? null, away: false,
      everyone: !more.people, attendees: more.people ?? [],
    }
    this.events.push(row)
    return row
  }

  /** A room or a one-to-one chat, with who is in it (`members` are people's keys). */
  room(label, members, more = {}) {
    const row = {
      decisionPolicy: null, adminOnlyPosting: false, mandatoryAnnouncements: false, viewerCanPost: true,
      id: randomUUID(), label, slug: null, type: 'dm', systemChannelType: null, dmUserId: null, isGroupDm: false,
      visibility: 'private', organizationId: this.org, scope: 'project', projectId: this.project, projectName: this.name,
      teamId: this.team, teamName: this.name, defaultThreadId: randomUUID(), lastMessageAt: null, topic: null,
      description: null, archivedAt: null, memberRole: 'member', muted: false, viewerCanManage: false,
      viewerCanManageAgents: false, createdAt: ago(60 * 24 * 40 - this.number()), madeBy: null, ...more,
      members: new Set(members), helpers: new Set(more.helpers ?? []), unread: more.unread ?? {},
    }
    this.rooms.push(row)
    this.messages[row.defaultThreadId] = []
    return row
  }

  /** `author` is a person, or a helper's id. */
  say(room, minutes, content, author) {
    const agent = typeof author === 'string'
    const row = {
      id: randomUUID(), threadId: room.defaultThreadId, ...(agent ? { agentId: author } : { userId: author.id, author: { id: author.id, displayName: author.displayName } }),
      role: agent ? 'assistant' : 'user', content, createdAt: ago(minutes), editedAt: null, deletedAt: null,
      isAnnouncement: false, requiresConfirmation: false, replyCount: 0, unreadReplyCount: 0, replyParticipantIds: [],
      metadata: {}, reactions: [], attachmentCount: 0,
    }
    this.messages[room.defaultThreadId].push(row)
    room.lastMessageAt = row.createdAt
    return row
  }

  /** Takes a helper on from the shelf, with a chat of its own for whoever made it. */
  hire(key, owner) {
    const listing = SHELF.find((row) => row.key === key)
    const helper = {
      recruitKey: key, teamId: this.team, id: randomUUID(), name: listing.name, role: listing.role, status: 'idle',
      ownerUserId: owner.id, owner: { userId: owner.id, displayName: owner.displayName, ownerState: 'active' },
      agentKind: 'shared', systemManaged: false, systemSlug: null, memberConversations: true, dmAddressable: true,
      parentAgentId: null, visibility: 'team', createdAt: ago(60 * 24 * 20 - this.number()),
    }
    this.helpers.push(helper)
    this.access[helper.id] = new Set()
    return helper
  }

  /** The person's own assistant's chat, made the first time it is asked for. */
  assistantRoom(asker) {
    this.assistant.rooms[asker.key] ??= this.room('Personal Assistant', [asker.key], {
      systemChannelType: 'personal_assistant', scope: 'standalone', teamName: 'Personal Assistant System',
    })
    return this.assistant.rooms[asker.key]
  }

  /** The space a shelf of notes lives in: the family's, or one person's own. */
  space(key) {
    this.spaces[key] ??= randomUUID()
    return this.spaces[key]
  }

  page(spaceId, title, body, more = {}) {
    const pageId = randomUUID()
    const row = {
      id: pageId, spaceId, title, summary: more.summary ?? null, metadata: null, documentRole: 'knowledge',
      kind: more.kind ?? 'document', parentPageId: null, position: this.pages.length, status: 'draft', labels: [],
      latestVersion: { id: randomUUID(), pageId, versionNumber: 1, draftRevision: 0, body, attachmentId: more.attachmentId ?? null, createdAt: ago(more.minutes ?? 90) },
      publishedVersion: null, publishedVersionId: null, revision: 0, deletedAt: null, mime: more.mime ?? null,
      createdAt: ago(more.minutes ?? 90), updatedAt: ago(more.minutes ?? 90),
    }
    this.pages.push(row)
    return row
  }
}

/** A family as it is the moment somebody makes it. */
export function blank(name, maker, ids = {}) {
  const home = new Household({
    team: ids.team ?? randomUUID(), org: ids.org ?? randomUUID(), project: ids.project ?? randomUUID(), name,
    external: { org: ids.externalOrg ?? `uoa-org-${randomUUID()}`, team: ids.externalTeam ?? `uoa-team-${randomUUID()}` },
  })
  home.people[maker.key] = { ...maker, role: 'owner' }
  home.main = home.room('general', [maker.key], {
    slug: 'general', type: 'standard', visibility: 'public', topic: null, viewerCanManage: true, viewerCanManageAgents: true,
  })
  home.toDo = home.board('To do', true, ago(5))
  home.shopping = home.board('Shopping', false, ago(4))
  // The parents' own project: who is its member may open the Safe.
  home.safeProject = { id: ids.safe ?? randomUUID(), name: 'Parents', createdAt: ago(3), members: new Set([maker.id]) }
  return home
}

export const ALEX = person(19, 'alex', 'Alex Reed', { email: 'alex@reed.example' })

/** The Carter family. */
export function carters() {
  const sarah = person(11, 'parent', 'Sarah Carter', { role: 'owner', colour: 'violet' })
  const home = blank('Carter family', sarah, {
    team: id(1), project: id(2), org: id(3), safe: id(4), externalOrg: 'uoa-org-carter', externalTeam: 'uoa-team-carter',
  })
  const people = home.people
  people.jo = person(12, 'jo', 'Jo Carter', { colour: 'green' })
  people.tom = person(13, 'tom', 'Tom Carter', { supervised: true, ageBand: '10-12', colour: 'orange' })
  people.mia = person(14, 'mia', 'Mia Carter', { supervised: true, ageBand: '6-7', colour: 'pink' })
  const { jo, tom, mia } = people
  for (const key of ['jo', 'tom', 'mia']) home.main.members.add(key)
  // Everybody has been here a while: their colour is chosen and their first steps are behind them.
  const steps = Object.fromEntries(['welcome', 'email', 'helpers', 'people', 'done'].map((step) => [step, 'done']))
  for (const row of Object.values(people)) home.settings[row.id] = { 'person.colour': row.colour, 'person.firstRun': { steps } }

  // Lists. The two starting lists keep the ids the walk opens by address.
  Object.assign(home.toDo, { id: id(52), columns: columns(id(52)), createdAt: '2026-11-02T09:00:00.000Z' })
  Object.assign(home.shopping, { id: id(51), columns: columns(id(51)), createdAt: '2026-11-02T09:00:01.000Z' })
  const trip = home.board('Skiing trip', false, '2026-12-01T18:30:00.000Z')
  const shopping = home.shopping.id
  const toDo = home.toDo.id
  home.task(shopping, 'Milk')
  home.task(shopping, 'Porridge oats')
  home.task(shopping, 'Clementines', { detail: 'The small sweet ones, two nets.' })
  home.task(shopping, 'Wrapping paper', { who: jo.id })
  home.task(shopping, 'Bread', { done: true })
  home.task(toDo, 'Book the dentist', { who: sarah.id, due: stamp(at(1, 0)) })
  home.task(toDo, 'Tidy your room', { who: tom.id, due: stamp(at(0, 17)) })
  home.task(toDo, 'Feed the fish', { who: mia.id, due: stamp(at(0, 0)) })
  home.task(toDo, 'Return library books', { due: stamp(at(-2, 0)) })
  home.task(toDo, 'Post the cards', { done: true, who: jo.id })
  home.task(trip.id, 'Wax the skis')
  home.task(trip.id, 'Find the passports', { who: sarah.id })

  // The calendar: something on now and next whenever the walk runs, so a young child's day has both.
  home.event('Piano lesson', fromNow(-20), fromNow(25), { people: [mia.id], location: 'Music school' })
  home.event('Tea together', fromNow(50), fromNow(110))
  // Two things at once for Tom, still ahead whenever the walk runs: a clash that is over is not said.
  const late = new Date().getHours() >= 17
  const ends = late ? fromNow(80) : at(0, 17, 30)
  home.event('Football', late ? fromNow(-10) : at(0, 16), ends, { people: [tom.id], location: 'School field' })
  home.event('Tom’s dentist', late ? fromNow(50) : at(0, 17), ends, { people: [tom.id] })
  home.event('Swimming lesson', at(1, 10), at(1, 11), { people: [mia.id], location: 'Leisure centre' })
  home.event('Parents’ evening', at(1, 18), at(1, 19, 30), { people: [sarah.id, jo.id] })
  home.event('Grandma visits', at(2), at(4), { allDay: true, notes: 'She arrives on the 11:40 train.' })
  home.event('Film night', at(3, 19), at(3, 21))

  // Helpers: Basil for the grown-ups, Digit for the children.
  const basil = home.hire('basil', sarah)
  const digit = home.hire('digit', sarah)
  home.access[basil.id].add('lists')
  home.allowed[tom.id] = [digit.id]
  home.allowed[mia.id] = [digit.id]

  // Chats.
  home.main.topic = null
  home.main.unread = { parent: 2 }
  home.say(home.main, 30, 'Who is collecting Mia from piano on Wednesday?', sarah)
  home.say(home.main, 12, 'I can, I finish at three.', jo)
  const withJo = home.room('Jo Carter', ['parent', 'jo'], { unread: { parent: 1 } })
  home.say(withJo, 40, 'Did you find the **passports**?', jo)
  const planning = home.room('trip', ['parent', 'jo'], {
    type: 'standard', visibility: 'protected', topic: 'Skiing trip', viewerCanManage: true, viewerCanManageAgents: true,
  })
  home.say(planning, 95, 'Skis are booked for the 27th.', sarah)
  const withBasil = home.room('Basil', ['parent'], { helpers: [basil.id] })
  home.say(withBasil, 250, 'Can you sort the weekly shop?', sarah)
  home.say(withBasil, 240, 'Lentil soup tonight: you have everything but the bread.', basil.id)
  home.assistantRoom(sarah)

  // What a parent may read of a child's chats with helpers.
  const homework = home.room('digit', ['tom'], { helpers: [digit.id] })
  const lines = [
    ['What is 3/4 + 1/8?', tom], ['What has to be true about the bottom numbers before you add them?', digit.id],
    ['They have to be the same?', tom], ['Yes. What could you turn 3/4 into so both are eighths?', digit.id],
    ['6/8', tom], ['Good. Now add the tops and tell me what you get.', digit.id],
  ]
  lines.forEach(([text, author], index) => home.say(homework, 95 - index * 3, text, author))
  home.childChats[tom.id] = [{ room: homework, title: 'Fractions homework', unchecked: true }]
  home.childChats[mia.id] = []
  home.memories[tom.id] = [{ id: randomUUID(), text: 'Tom finds fractions easier with pizza slices.', agent: { id: digit.id, name: 'Digit' }, createdAt: ago(60 * 24 * 3) }]
  home.rules[tom.id] = [{ id: randomUUID(), text: 'Give hints, not answers.', agentId: null, updatedAt: ago(60 * 24 * 9), updatedByUserId: sarah.id }]
  home.rules[mia.id] = []

  // Notes: two of the family's, one of Sarah's own, and one the app can only show.
  const family = home.space('family')
  home.page(family, 'Wifi and bins', '<p>Wifi password is on the fridge.</p><ul><li><p>Black bin: Tuesday</p></li><li><p>Recycling: every other Friday</p></li></ul>', { summary: 'Wifi password is on the fridge.', minutes: 60 * 26 })
  home.page(family, 'Holiday packing', '<h2>Skiing</h2><p>Passports, <strong>gloves</strong>, sun cream.</p>', { summary: 'Skiing', minutes: 200 })
  home.page(family, 'School timetable', '<table><tbody><tr><td><p>Mon</p></td><td><p>PE</p></td></tr></tbody></table>', { summary: 'Mon PE', minutes: 60 * 50 })
  home.page(home.space('mine:' + sarah.id), 'Present ideas', '<p>Jo: the blue scarf.</p>', { summary: 'Jo: the blue scarf.', minutes: 500 })

  // The Safe, with one login and one document.
  home.secrets.push(home.login({ description: 'School portal', userName: 'sarah.carter', webAddress: 'https://school.example', note: 'Reports come out in July.' }, 'open sesame'))
  const scan = home.page(home.space('safe'), 'Passports.pdf', null, { kind: 'file', mime: 'application/pdf', attachmentId: randomUUID(), minutes: 60 * 24 * 12 })
  home.files[scan.latestVersion.id] = { bytes: Buffer.from('%PDF-1.4 example'), mime: 'application/pdf' }

  // What is waiting for Sarah, and an invitation nobody has taken up yet.
  home.alerts[sarah.id] = [
    { id: randomUUID(), kind: 'task_assigned', actorDisplayName: 'Jo Carter', taskId: home.tasks[5].id, createdAt: ago(45), readAt: null },
    { id: randomUUID(), kind: 'supervisor_concern', actorDisplayName: 'Tom Carter', supervisorConcern: { reason: 'asked a helper about staying out late' }, createdAt: ago(180), readAt: null },
  ]
  home.invitations.push({ inviteId: randomUUID(), email: 'gran@carters.example', name: 'Gran', teamRole: 'member', status: 'pending', supervision: null, createdAt: ago(60 * 24 * 2) })
  return home
}

Household.prototype.login = function login(fields, value) {
  const name = fields.name ?? 'LOGIN_' + randomUUID().slice(0, 6).toUpperCase()
  return {
    reference: 'sec_' + randomUUID().replaceAll('-', ''), name, description: fields.description ?? null, provider: null,
    userName: fields.userName ?? null, webAddress: fields.webAddress ?? null, note: fields.note ?? null,
    scopeType: 'project', scopeId: this.safeProject.id, locked: false, rotatedAt: null, expiresAt: null, status: 'active',
    createdAt: stamp(now()), updatedAt: stamp(now()), viewerMayManage: true, value,
  }
}

// The installers' team the Calendar's planning journey works with, on a local
// install: six people beside the signed-in planner, two crews, places, vans
// and tools, three projects with their tickets, and a week of shifts with
// their journeys. People and projects are rows; everything of the calendar
// itself is made through the real API, as the planner or as the person it is
// about, so what the pages draw is what the product stores.
import { randomBytes, scryptSync } from 'node:crypto'
import { API_URL } from '../navigation/lib/config.mjs'

export const SUFFIX = 'calendar-plan-journey.test'
export const ZONE = 'Europe/Prague'
const PROJECTS = ['Harbour Street kitchen', 'Mill Lane refit', 'Hillside School labs']
const SETTINGS = ['clock.timeZone', 'person.workingHours', 'person.timeOff', 'calendar.teamVisibility']

/** The offset of the browser's zone at noon of a day, in hours. No planned hour here falls in a clock change. */
const offsetOn = (day) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', hourCycle: 'h23' })
  .format(new Date(`${day}T12:00:00Z`))) - 12
/** A wall-clock time in the browser's zone, as an instant. */
export const at = (day, time) => new Date(Date.parse(`${day}T${time}:00Z`) - offsetOn(day) * 3_600_000).toISOString()
export const dayAfter = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
/** Today as the browser's zone has it: this machine's own clock may still be on the day before. */
export const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date())
/** The Monday after today: every day of its week is still ahead. */
export const MONDAY = dayAfter(TODAY, ((8 - new Date(`${TODAY}T00:00:00Z`).getUTCDay()) % 7) || 7)
export const DAY = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((name, index) => [name, dayAfter(MONDAY, index)]))

export const call = async (token, method, path, body) => {
  const response = await fetch(`${API_URL}${path}`, { method, headers: {
    ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
  body: body === undefined ? undefined : JSON.stringify(body) })
  const json = await response.json().catch(() => null)
  return { status: response.status, data: json?.data ?? null, error: json?.error ?? null }
}
const must = async (...request) => {
  const answer = await call(...request)
  if (answer.status >= 300) throw new Error(`${request[1]} ${request[2]} → ${answer.status} ${JSON.stringify(answer.error)}`)
  return answer.data
}

/** Everything a part planned, linked or set, back to an empty calendar. The people stay. */
const clear = async (prisma, session) => {
  const { organizationId, teamId } = session.me.context
  await prisma.nessieCalendar.deleteMany({ where: { teamId } })
  await prisma.nessieCalendarCrew.deleteMany({ where: { teamId } })
  await prisma.nessieCalendarPlace.deleteMany({ where: { teamId } })
  await prisma.nessieCalendarBookable.deleteMany({ where: { teamId } })
  await prisma.task.deleteMany({ where: { organizationId, project: { teamId, name: { in: PROJECTS } } } })
  await prisma.project.deleteMany({ where: { organizationId, teamId, name: { in: PROJECTS } } })
  await prisma.scopedSetting.deleteMany({ where: { organizationId, key: { in: SETTINGS } } })
  await prisma.userAlert.deleteMany({ where: { organizationId, kind: 'calendar_shift' } })
}

export const cleanup = async (prisma, session) => {
  await clear(prisma, session)
  const people = await prisma.user.findMany({ where: { email: { endsWith: `@${SUFFIX}` } }, select: { id: true } })
  if (people.length === 0) return
  const ids = people.map((user) => user.id)
  // Signing in gave each of them conversations with the agents, which go before their owner does.
  await prisma.channel.deleteMany({ where: { type: 'dm', members: { some: { userId: { in: ids } } } } })
  await prisma.user.deleteMany({ where: { id: { in: ids } } })
}

/** The installers, each signed in. Once for a whole run: signing in is limited, as it is for anybody. */
export const hire = async (prisma, session) => {
  const { organizationId, projectId, teamId } = session.me.context
  await cleanup(prisma, session)
  const person = async (displayName) => {
    const password = randomBytes(24).toString('hex')
    const salt = randomBytes(16).toString('hex')
    const user = await prisma.user.create({ data: { displayName,
      email: `${displayName.toLowerCase().replace(' ', '.')}@${SUFFIX}`,
      passwordHash: `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}` } })
    await prisma.organizationMember.create({ data: { organizationId, userId: user.id, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId, userId: user.id } })
    await prisma.projectMember.create({ data: { projectId, userId: user.id } })
    const signedIn = await must(null, 'POST', '/api/auth/session', { email: user.email, password })
    const scope = { organizationId, projectId, teamId }
    const { token } = await must(signedIn.token, 'POST', '/api/auth/switch-context', scope)
    return { id: user.id, name: displayName, token }
  }
  const people = {}
  for (const name of ['Tom Barker', 'Nina Shaw', 'Omar Haddad', 'Lena Fischer', 'Jack Reid', 'Priya Nair']) {
    people[name.split(' ')[0].toLowerCase()] = await person(name)
  }
  return people
}

/** The team's week, planned from nothing. */
export const seed = async (prisma, session, people) => {
  const { organizationId, teamId } = session.me.context
  const planner = session.me.user.id
  await clear(prisma, session)

  const setting = (userId, key, value) => prisma.scopedSetting.create({ data: {
    organizationId, scope: 'user', userId, key, value, updatedByUserId: userId } })
  const works = async (userId, start, end) => {
    await setting(userId, 'clock.timeZone', { timeZone: ZONE })
    await setting(userId, 'person.workingHours', { days: Object.fromEntries(Object.keys(DAY)
      .map((day) => [day, day === 'sat' || day === 'sun' ? null : { start, end }])) })
  }
  for (const { id } of Object.values(people)) await works(id, '07:00', '16:30')
  await works(planner, '08:00', '17:00')
  const { tom, nina, omar, lena, jack, priya } = people

  const project = async (name, tickets) => {
    const made = await prisma.project.create({ data: { organizationId, teamId, name } })
    for (const userId of [planner, ...Object.values(people).map((entry) => entry.id)]) {
      await prisma.projectMember.create({ data: { projectId: made.id, userId } })
    }
    const board = await prisma.board.create({ data: { organizationId, projectId: made.id, name: 'Board', isDefault: true, position: 0 } })
    await prisma.boardColumn.create({ data: { boardId: board.id, organizationId, name: 'To do', category: 'todo', position: 0 } })
    const rows = []
    for (const ticket of tickets) {
      rows.push(await prisma.task.create({ data: { organizationId, projectId: made.id, status: 'assigned', createdByUserId: planner, ...ticket } }))
    }
    return { id: made.id, name, tickets: rows }
  }
  const due = (day) => new Date(`${day}T00:00:00Z`)
  const harbour = await project(PROJECTS[0], [
    { title: 'Install the base units', assigneeUserId: tom.id, dueDate: due(DAY.wed) },
    { title: 'Order the worktops', assigneeUserId: planner, dueDate: due(dayAfter(TODAY, -2)) },
  ])
  const mill = await project(PROJECTS[1], [
    { title: 'Agree the new layout with the owners', assigneeUserId: planner, dueDate: due(dayAfter(TODAY, 3)) },
    { title: 'Remove the old kitchen', assigneeUserId: omar.id, dueDate: due(DAY.tue) },
  ])
  const hillside = await project(PROJECTS[2], [
    { title: 'Write the quote for the second lab', assigneeUserId: planner, dueDate: due(dayAfter(TODAY, 5)) },
    { title: 'Book the lift engineer', assigneeUserId: planner, dueDate: due(dayAfter(TODAY, 21)) },
  ])

  const as = session.token
  const place = (name, address, notes = '') => must(as, 'POST', '/api/v1/comms/calendar/places', { name, address, notes })
  const depot = await place('Depot', 'Unit 4, Dock Road')
  const harbourSite = await place('Harbour Street 14', '14 Harbour Street', 'Gate code 4471. Park behind the bakery.')
  const millSite = await place('Mill Lane 3', '3 Mill Lane', 'Ring Mrs Okafor ten minutes before you arrive.')
  const school = await place('Hillside School', 'Hillside Road 1', 'Sign in at the office. No drilling before 9:00.')
  const bookable = (kind, name, detail, seats = null) => must(as, 'POST', '/api/v1/comms/calendar/bookables', { kind, name, detail, seats })
  const whiteVan = await bookable('vehicle', 'White van', 'LN26 KXA', 3)
  const blueVan = await bookable('vehicle', 'Blue van', 'LN24 TRB', 3)
  const drill = await bookable('equipment', 'Core drill', 'SN 20418')
  const room = await bookable('room', 'Meeting room', 'First floor', 8)
  const crew = (name, colour, members, bookableIds) => must(as, 'POST', '/api/v1/comms/calendar/crews',
    { name, colour, members: members.map((entry) => entry.id), leadUserId: members[0].id, placeId: depot.id, bookableIds, notes: '' })
  const north = await crew('Installers north', 'blue', [tom, nina], [whiteVan.id])
  const south = await crew('Installers south', 'green', [omar, lena], [blueVan.id])

  const event = (calendar, body) => must(as, 'POST', `/api/v1/comms/calendars/${calendar}/events`, body)
  const span = (day, from, to, until = day) => ({ start: at(day, from), end: at(until, to) })
  const way = (minutes, distanceKm, driver) => ({ minutes, distanceKm, fromPlaceId: depot.id, driverUserId: driver.id })
  const both = (minutes, km, driver) => ({ there: way(minutes, km, driver), back: way(minutes, km, driver) })
  const onCrew = (team, members) => (
    { crewId: team.id, attendees: members.map((entry) => entry.id), leadUserId: members[0].id })

  // Published: the north crew at Harbour Street from Monday to Wednesday, one repeat.
  const install = await event('schedule', { kind: 'shift', title: 'Install the kitchen', ...span(DAY.mon, '08:00', '16:00'),
    breakMinutes: 30, projectId: harbour.id, taskId: harbour.tickets[0].id, placeId: harbourSite.id,
    ...onCrew(north, [tom, nina]),
    bookableIds: [whiteVan.id, drill.id], travel: both(35, 24, tom), repeat: { every: 'day', interval: 1, until: DAY.wed },
    notes: 'Base units first, then the wall units. The worktop comes on Thursday.' })
  const strip = await event('schedule', { kind: 'shift', title: 'Remove the old kitchen', ...span(DAY.mon, '07:30', '15:30'),
    breakMinutes: 30, projectId: mill.id, taskId: mill.tickets[1].id, placeId: millSite.id,
    ...onCrew(south, [omar, lena]),
    bookableIds: [blueVan.id], travel: both(20, 11, omar), repeat: { every: 'day', interval: 1, until: DAY.fri } })
  const late = await event('schedule', { kind: 'shift', title: 'Seal the floor', ...span(DAY.tue, '14:00', '23:00'),
    projectId: mill.id, placeId: millSite.id, attendees: [priya.id], leadUserId: priya.id })
  const early = await event('schedule', { kind: 'shift', title: 'Take the delivery', ...span(DAY.wed, '06:00', '10:00'),
    placeId: depot.id, attendees: [priya.id], headcount: 2 })
  const walk = await must(people.tom.token, 'POST', '/api/v1/comms/calendars/schedule/events', { kind: 'shift', title: 'Hand over to the customer',
    ...span(DAY.thu, '13:00', '15:00'), projectId: harbour.id, placeId: harbourSite.id, attendees: [planner, tom.id], leadUserId: planner })
  // Drafts: the end of the week, still a person short, and one double booking.
  const worktop = await event('schedule', { kind: 'shift', title: 'Fit the worktop', draft: true, ...span(DAY.thu, '08:00', '12:00'),
    projectId: harbour.id, placeId: harbourSite.id, ...onCrew(north, [tom, nina]), headcount: 3,
    bookableIds: [whiteVan.id], travel: both(35, 24, nina) })
  const labs = await event('schedule', { kind: 'shift', title: 'Measure the labs', draft: true, ...span(DAY.thu, '09:00', '13:00'),
    projectId: hillside.id, placeId: school.id, attendees: [jack.id, nina.id], leadUserId: nina.id })
  const unload = await event('schedule', { kind: 'shift', title: 'Unload the oven', draft: true, ...span(DAY.fri, '08:00', '10:00'),
    placeId: depot.id, attendees: [], headcount: 2 })

  // What the crews answered, each by themselves.
  const answer = (who, id, value, note) => must(who.token, 'POST', `/api/v1/comms/calendars/events/${id}/answer`, { answer: value, ...(note ? { note } : {}) })
  await answer(tom, install.id, 'accepted')
  await answer(nina, install.id, 'accepted')
  await answer(omar, strip.id, 'accepted')
  await answer(lena, strip.id, 'declined', 'At the dentist until noon.')

  // The team's own calendar: a briefing for everybody, and Jack's holiday.
  const team = await must(as, 'POST', '/api/v1/comms/calendars', { kind: 'team', name: 'Team days' })
  await event(team.id, { title: 'Safety briefing', ...span(DAY.mon, '16:30', '17:00'), everyone: true, bookableIds: [room.id] })
  await event(team.id, { title: 'Jack on holiday', allDay: true, away: true, start: at(DAY.mon, '00:00'), end: at(DAY.wed, '00:00'), attendees: [jack.id] })

  // The planner's own week.
  const own = (body) => event('mine', body)
  const supplier = await own({ title: 'Worktop supplier', ...span(DAY.mon, '10:00', '11:00'), location: 'Video call' })
  await own({ kind: 'block', title: 'Plan next week', ...span(DAY.tue, '09:00', '11:00') })
  const quote = await own({ kind: 'block', title: 'Write the quote for the second lab', ...span(DAY.wed, '13:00', '15:30'),
    taskId: hillside.tickets[0].id, projectId: hillside.id })
  await own({ kind: 'journey', title: 'Drive to Hillside School', ...span(DAY.wed, '09:00', '09:40'),
    fromPlaceId: depot.id, placeId: school.id, distanceKm: 31 })
  await own({ title: 'Trade fair', allDay: true, start: at(DAY.fri, '00:00'), end: at(DAY.sat, '00:00'), location: 'Exhibition hall' })
  // Today, for the day view and for starting work.
  await own({ title: 'Call the tiler', ...span(TODAY, '09:30', '10:00') })
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', hourCycle: 'h23' }).format(new Date()))
  const time = (value) => `${String(Math.min(Math.max(value, 0), 23)).padStart(2, '0')}:${value > 23 ? '55' : '00'}`
  const today = await must(people.tom.token, 'POST', '/api/v1/comms/calendars/schedule/events', { kind: 'shift', title: 'Check the finished flat',
    ...span(TODAY, time(hour - 1), time(hour + 6)), projectId: harbour.id, placeId: harbourSite.id,
    attendees: [planner], leadUserId: planner })

  return {
    people, planner, projects: { harbour, mill, hillside }, places: { depot, harbourSite, millSite, school },
    bookables: { whiteVan, blueVan, drill, room }, crews: { north, south },
    events: { install, strip, late, early, walk, worktop, labs, unload, supplier, quote, today }, teamCalendar: team,
  }
}

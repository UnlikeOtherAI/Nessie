import assert from 'node:assert/strict'
import test from 'node:test'
import type {
  CalendarBookable, CalendarCrew, CalendarLinked, CalendarPlace, CalendarTried, NessieCalendar, NessieCalendarEvent,
  TeamCalendarWeek,
} from '@nessie/schemas'

import { at, calendarTeam, dayAfter, MONDAY } from './calendar-schedule-support.js'

/**
 * Planning a team's work against Postgres (docs/standards/nessie-calendars.md →
 * "Shifts"): drafts and publishing, journeys, repeats, crews, answers and open
 * places, who may plan, what a shift is linked to, and the bell.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const WEEK = `from=${at('00:00')}&to=${at('00:00', dayAfter(MONDAY, 7))}`
const EVENTS = '/api/v1/comms/calendars/events'
const TUESDAY = dayAfter(MONDAY, 1)

dbTest('a draft is the planner’s alone until it is published, and then each person hears once', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  team.as('jana')
  const first = await team.plan({ draft: true, attendees: [users.petr, users.eva] })
  await team.plan({ draft: true, attendees: [users.petr], title: 'Boiler', start: at('07:00', TUESDAY), end: at('12:00', TUESDAY) })
  assert.equal(first.draft, true)
  assert.deepEqual(await team.bells('petr'), [], 'a draft is told to nobody')

  // Narrow planning to Jana: from here on Petr reads the calendar and cannot change it.
  const calendarId = (await team.schedule()).scheduleCalendarId!
  assert.equal((await team.call('PATCH', `/api/v1/comms/calendars/${calendarId}`,
    { planners: { only: true, userIds: [users.jana] } })).status, 200)
  team.as('petr')
  const forPetr = await team.schedule()
  assert.deepEqual([forPetr.canPlan, team.eventsIn(forPetr)], [false, []], 'a draft is not there for somebody who cannot plan')
  assert.equal((await team.call('GET', `${EVENTS}/${first.id}`)).status, 404)
  const refused = await team.call('POST', '/api/v1/comms/calendars/schedule/events', team.shift())
  assert.deepEqual([refused.status, refused.code], [403, 'FORBIDDEN'])
  assert.equal((await team.call('POST', '/api/v1/comms/calendar/places', { name: 'Depot' })).status, 403)
  const week = (await team.call<TeamCalendarWeek>('GET', `/api/v1/comms/calendar/team-week?${WEEK}`)).data
  assert.ok(!JSON.stringify(week).includes('Roof install'), 'nor in the team’s week')

  team.as('jana')
  const published = await team.call('POST', '/api/v1/comms/calendar/schedule/publish',
    { from: at('00:00'), to: at('00:00', dayAfter(MONDAY, 7)) })
  assert.deepEqual(published.data, { published: 2, told: 2 })
  const petrBells = await team.bells('petr')
  assert.deepEqual(petrBells.map(({ reason, count, title, eventId }) => ({ reason, count, title, eventId })),
    [{ reason: 'published', count: 2, title: 'Roof install', eventId: first.id }], 'two shifts, one bell')
  assert.equal((await team.bells('eva')).length, 1)
  assert.deepEqual((await team.call('POST', '/api/v1/comms/calendar/schedule/publish', { eventIds: [first.id] })).data,
    { published: 0, told: 0 }, 'publishing twice tells nobody twice')

  // Published, it takes Petr's time in everybody's week, and is his to read.
  team.as('eva')
  const seen = (await team.call<TeamCalendarWeek>('GET', `/api/v1/comms/calendar/team-week?${WEEK}`)).data
  const petrRow = seen.people.find((person) => person.userId === users.petr)!
  assert.deepEqual(petrRow.events.map((event) => [event.title, event.eventId, event.kind]).sort(),
    [['Boiler', petrRow.events.find((event) => event.title === 'Boiler')!.eventId, 'shift'], ['Roof install', first.id, 'shift']])
  assert.equal(petrRow.calendar, 'not_connected', 'a shift says nothing of the rest of his week')
  assert.deepEqual(seen.mine.map((event) => event.id), [first.id], 'her own, whole')

  // A published event does not become a draft again.
  team.as('jana')
  assert.equal((await team.call('PATCH', `${EVENTS}/${first.id}`, { draft: true })).status, 400)
  // A move is told to who is on it, in place of the news they have not read; a removal is told too.
  await team.call('PATCH', `${EVENTS}/${first.id}`, { start: at('08:00') })
  assert.deepEqual((await team.bells('eva')).map((bell) => bell.reason), ['changed'])
  await team.call('PATCH', `${EVENTS}/${first.id}`, { notes: 'Bring the long ladder' })
  assert.deepEqual((await team.bells('eva')).map((bell) => bell.reason), ['changed'], 'a note rings nobody')
  await team.readBells('eva')
  await team.call('DELETE', `${EVENTS}/${first.id}`)
  assert.deepEqual((await team.bells('eva')).map((bell) => [bell.reason, bell.eventId]), [['removed', null]])
  assert.deepEqual(await team.bells('jana'), [], 'nobody is told what they did themselves')
})

dbTest('journeys keep to their shift: its time, its people and its vehicle', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  team.as('jana')
  const make = async <Row>(path: string, body: Record<string, unknown>) =>
    (await team.call<Row>('POST', `/api/v1/comms/calendar/${path}`, body)).data
  const depot = await make<CalendarPlace>('places', { name: 'Depot', address: 'Dílenská 1' })
  const site = await make<CalendarPlace>('places', { name: 'Hillside 4', address: 'Hillside 4', notes: 'Gate 1234' })
  const van = await make<CalendarBookable>('bookables', { kind: 'vehicle', name: 'Van 1', detail: '1AB 2345', seats: 2 })
  const drill = await make<CalendarBookable>('bookables', { kind: 'equipment', name: 'Core drill' })
  const way = { minutes: 45, fromPlaceId: depot.id, driverUserId: users.petr, distanceKm: 32 }
  const made = await team.plan({
    placeId: site.id, attendees: [users.petr, users.eva], bookableIds: [van.id, drill.id], travel: { there: way, back: way },
  })
  const read = await team.detail(made.id)
  assert.deepEqual(read.journeys.map((journey) => [
    journey.leg, journey.start, journey.end, journey.fromPlace?.name, journey.place?.name, journey.leadUserId,
    journey.bookables?.map((item) => item.name), journey.attendees.length,
  ]), [
    ['there', at('06:15'), at('07:00'), 'Depot', 'Hillside 4', users.petr, ['Van 1'], 2],
    ['back', at('15:00'), at('15:45'), 'Hillside 4', 'Depot', users.petr, ['Van 1'], 2],
  ])
  assert.equal(read.places.find((place) => place.id === site.id)!.notes, 'Gate 1234', 'the way in is on the shift')
  assert.deepEqual((await team.schedule()).travel, [{
    fromPlaceId: [depot.id, site.id].sort()[0], toPlaceId: [depot.id, site.id].sort()[1], distanceKm: 32, minutes: 45,
  }], 'the next shift there knows how long the way takes')

  // On the team's week all three carry the shift's name, so a journey says which way it goes.
  const week = (await team.call<TeamCalendarWeek>('GET', `/api/v1/comms/calendar/team-week?${WEEK}`)).data
  assert.deepEqual(week.people.find((person) => person.userId === users.petr)!.events
    .map((event) => [event.title, event.kind, event.leg]).sort(), [
    [made.title, 'journey', 'back'], [made.title, 'journey', 'there'], [made.title, 'shift', undefined],
  ])

  // The shift moves and loses Eva; its journeys do the same without being asked.
  await team.call('PATCH', `${EVENTS}/${made.id}`, { start: at('09:00'), attendees: [users.petr] })
  const moved = await team.detail(made.id)
  assert.deepEqual(moved.journeys.map((journey) => [journey.start, journey.end, journey.attendees]), [
    [at('08:15'), at('09:00'), [users.petr]], [at('17:00'), at('17:45'), [users.petr]],
  ])
  // Changing the journey changes the travel, never the shift.
  await team.call('PATCH', `${EVENTS}/${moved.journeys[0]!.id}`, { start: at('08:00') })
  assert.equal((await team.detail(made.id)).journeys[0]!.start, at('08:00'))
  await team.call('DELETE', `${EVENTS}/${moved.journeys[1]!.id}`)
  const oneWay = await team.detail(made.id)
  assert.deepEqual([oneWay.journeys.map((journey) => journey.leg), oneWay.event.start], [['there'], at('09:00')])
  const fromJourney = await team.detail(oneWay.journeys[0]!.id)
  assert.equal(fromJourney.shift?.id, made.id, 'a journey leads to its shift')

  // A removed place stays in words on the shift, and a removed van leaves it.
  await team.call('DELETE', `/api/v1/comms/calendar/places/${site.id}`)
  await team.call('DELETE', `/api/v1/comms/calendar/bookables/${van.id}`)
  const after = await team.detail(made.id)
  assert.deepEqual([after.event.place, after.event.location], [undefined, 'Hillside 4, Hillside 4'])
  assert.deepEqual(after.event.bookables?.map((item) => item.name), ['Core drill'])
  await team.call('DELETE', `${EVENTS}/${made.id}`)
  assert.equal(await team.prisma.nessieCalendarEvent.count({ where: { teamId: team.teamId } }), 0, 'journeys go with their shift')
})

dbTest('a repeat makes events of its own, and a change reaches as many of them as asked', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  team.as('jana')
  const first = await team.plan({
    attendees: [users.petr], travel: { there: { minutes: 30, fromLocation: 'Depot' }, back: null },
    repeat: { every: 'week', interval: 1, days: ['mon', 'wed'], until: dayAfter(MONDAY, 13) },
  })
  const inOrder = async () => team.eventsIn(await team.schedule(MONDAY, 42)).filter((event) => event.kind === 'shift')
    .sort((left, right) => left.start.localeCompare(right.start))
  const days = async () => (await inOrder()).map((event) => event.start.slice(0, 16))
  const [mon, wed, mon2, wed2] = [0, 2, 7, 9].map((offset) => dayAfter(MONDAY, offset)) as [string, string, string, string]
  assert.deepEqual(await days(), [mon, wed, mon2, wed2].map((day) => `${day}T07:00`))
  assert.deepEqual((await team.bells('petr')).map((bell) => [bell.reason, bell.count]), [['published', 4]])
  assert.equal(await team.prisma.nessieCalendarEvent.count({ where: { teamId: team.teamId, kind: 'journey' } }), 4)

  // One: only it moves. Following: the rest go as many days on, at the new time, and keep what was changed on them.
  const shifts = await inOrder()
  await team.call('PATCH', `${EVENTS}/${shifts[3]!.id}`, { title: 'Roof install, handover', scope: 'one' })
  await team.call('PATCH', `${EVENTS}/${shifts[1]!.id}`,
    { start: at('09:00', wed), end: at('17:00', wed), scope: 'following' })
  assert.deepEqual(await days(), [`${mon}T07:00`, `${wed}T09:00`, `${mon2}T09:00`, `${wed2}T09:00`])
  assert.equal((await inOrder())[3]!.title, 'Roof install, handover')
  const position = (await team.detail(shifts[1]!.id)).series!
  assert.deepEqual([position.count, position.position, position.previousId, position.nextId], [4, 2, first.id, shifts[2]!.id])

  // A longer series keeps the events it still has, with their ids; ending one takes the later ones away.
  await team.call('PATCH', `${EVENTS}/${first.id}`,
    { repeat: { every: 'week', interval: 1, days: ['mon', 'wed'], until: dayAfter(MONDAY, 16) } })
  const longer = await inOrder()
  assert.equal(longer.length, 6)
  assert.deepEqual(longer.slice(0, 4).map((event) => event.id), shifts.map((event) => event.id))
  await team.call('PATCH', `${EVENTS}/${longer[2]!.id}`, { repeat: null })
  assert.deepEqual((await inOrder()).map((event) => event.id), longer.slice(0, 3).map((event) => event.id))
  assert.equal((await team.detail(longer[2]!.id)).series, null)

  await team.call('DELETE', `${EVENTS}/${longer[0]!.id}?scope=all`)
  assert.deepEqual((await inOrder()).map((event) => event.id), [longer[2]!.id])
})

dbTest('a rota of days on and off lands on its days, and a copied week comes as drafts', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  team.as('jana')
  await team.plan({ attendees: [users.petr], repeat: { every: 'rota', on: 4, off: 4, until: dayAfter(MONDAY, 11) } })
  const offsets = (events: NessieCalendarEvent[]) => events.map((event) =>
    (Date.parse(event.start.slice(0, 10)) - Date.parse(MONDAY)) / (24 * 60 * 60 * 1000)).sort((left, right) => left - right)
  assert.deepEqual(offsets(team.eventsIn(await team.schedule(MONDAY, 14))), [0, 1, 2, 3, 8, 9, 10, 11])

  await team.plan({ title: 'One day', start: at('08:00', TUESDAY), end: at('10:00', TUESDAY), attendees: [users.eva],
    travel: { there: { minutes: 20, fromLocation: 'Depot' }, back: null } })
  const next = dayAfter(MONDAY, 21)
  const copied = await team.call('POST', '/api/v1/comms/calendar/schedule/copy',
    { from: at('00:00'), to: at('00:00', dayAfter(MONDAY, 7)), onto: at('00:00', next) })
  assert.deepEqual(copied.data, { copied: 5 })
  const copies = team.eventsIn(await team.schedule(next))
  assert.ok(copies.every((event) => event.draft && !event.seriesId), 'a copy is a draft, of no series')
  assert.deepEqual(copies.filter((event) => event.kind === 'journey').map((event) => event.start),
    [at('07:40', dayAfter(next, 1))], 'the journey came along')
  assert.equal((await team.bells('eva')).length, 1, 'nobody hears of a copy until it is published')
})

dbTest('a crew brings its people and vehicles, and its shifts follow it', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  team.as('jana')
  const van = (await team.call<CalendarBookable>('POST', '/api/v1/comms/calendar/bookables', { kind: 'vehicle', name: 'Van 1', seats: 1 })).data
  const crew = (await team.call<CalendarCrew>('POST', '/api/v1/comms/calendar/crews',
    { name: 'North', members: [users.petr, users.jana], leadUserId: users.petr, bookableIds: [van.id] })).data
  const made = await team.plan({ crewId: crew.id, travel: { there: { minutes: 20, fromLocation: 'Depot' }, back: null } })
  assert.deepEqual([[...made.attendees].sort(), made.leadUserId, made.bookables?.map((item) => item.name)],
    [[users.petr, users.jana].sort(), users.petr, ['Van 1']])
  const plan = await team.schedule()
  const way = team.eventsIn(plan).find((event) => event.shiftId === made.id)!
  assert.deepEqual(plan.checks.filter((check) => check.kind === 'seats'), [{ kind: 'seats', eventId: way.id, count: 1 }],
    'two people do not fit a van with one seat')

  await team.readBells('petr')
  await team.call('PATCH', `/api/v1/comms/calendar/crews/${crew.id}`, { members: [users.eva, users.jana] })
  const after = await team.detail(made.id)
  assert.deepEqual([...after.event.attendees].sort(), [users.eva, users.jana].sort())
  assert.deepEqual([(await team.bells('petr')).map((bell) => bell.reason), (await team.bells('eva')).map((bell) => bell.reason)],
    [['removed'], ['published']])
  assert.equal((await team.call('DELETE', `/api/v1/comms/calendar/crews/${crew.id}`)).status, 200)
  const kept = await team.detail(made.id)
  assert.deepEqual([kept.event.crew, kept.event.attendees.length], [undefined, 2], 'the shift outlives its crew')
})

dbTest('what a shift would run into is said before it is saved, from what its writer may see', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  const ask = async (body: Record<string, unknown>) =>
    team.call<CalendarTried>('POST', '/api/v1/comms/calendar/schedule/try', body)
  team.as('jana')
  const roof = await team.plan({ draft: true, attendees: [users.petr, users.eva] })
  const boiler = { kind: 'shift', start: at('14:00'), end: at('18:00'), attendees: [users.petr] }
  const said = await ask(boiler)
  assert.equal(said.status, 200, said.message)
  assert.deepEqual(said.data.checks, [{ kind: 'double_booked', eventId: 'new', userId: users.petr, otherEventId: roof.id }])
  assert.deepEqual(said.data.events.map((event) => event.title), ['Roof install'], 'with what it clashes with, to name it')
  assert.deepEqual((await ask({ ...boiler, start: at('15:00') })).data, { checks: [], events: [] })
  assert.deepEqual((await ask({ ...boiler, eventId: roof.id })).data.checks, [], 'a shift does not clash with itself')
  assert.equal(team.eventsIn(await team.schedule()).length, 1, 'asking saves nothing')
  assert.equal((await ask({ ...boiler, end: at('13:00') })).status, 400)

  await team.call('PATCH', `/api/v1/comms/calendars/${roof.calendarId}`, { planners: { only: true, userIds: [users.jana] } })
  team.as('eva')
  assert.deepEqual((await ask(boiler)).data.checks, [], 'a draft is not hinted at to somebody who cannot see it')
})

dbTest('a warning names what it is with, on the days asked about or not', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  team.as('jana')
  const late = await team.plan({ title: 'Night delivery', attendees: [users.petr], start: at('14:00'), end: at('22:00') })
  const early = await team.plan({ title: 'Early start', attendees: [users.petr], start: at('05:00', TUESDAY), end: at('09:00', TUESDAY) })
  const tuesday = await team.schedule(TUESDAY, 1)
  assert.deepEqual(team.eventsIn(tuesday).map((event) => event.id), [early.id])
  assert.deepEqual(tuesday.checks.map((check) => [check.kind, check.otherEventId]), [['rest', late.id]])
  assert.deepEqual(tuesday.against.map((event) => event.title), ['Night delivery'], 'Monday is not on screen, and is named')
  assert.deepEqual((await team.schedule(MONDAY, 2)).against, [], 'what is in the answer already is not said twice')
  assert.deepEqual((await team.detail(early.id)).against.map((event) => event.id), [late.id], 'its own page leads to it')
})

dbTest('an event’s page hints at nothing its reader cannot read', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  const project = await team.makeProject('Hillside', ['jana', 'eva'])
  team.as('jana')
  const calendar = (await team.call<NessieCalendar>('POST', '/api/v1/comms/calendars',
    { kind: 'project', name: 'Hillside plan', projectId: project })).data
  const survey = await team.plan({ title: 'Survey', attendees: [users.petr, users.eva], start: at('08:00'), end: at('10:00') }, calendar.id)
  await team.plan({ title: 'Interview', attendees: [users.eva], start: at('09:00'), end: at('11:00') }, calendar.id)
  const draft = await team.plan({ title: 'Roof install', draft: true, attendees: [users.petr], start: at('09:30'), end: at('12:00') })
  await team.call('PATCH', `/api/v1/comms/calendars/${draft.calendarId}`, { planners: { only: true, userIds: [users.jana] } })
  const said = async () => {
    const page = await team.detail(survey.id)
    assert.equal(page.checks.filter((check) => check.otherEventId).length, page.against.length)
    return page.against.map((event) => event.title).sort()
  }
  assert.deepEqual(await said(), ['Interview', 'Roof install'], 'Jana opens the project and plans the shifts')
  team.as('eva')
  assert.deepEqual(await said(), ['Interview'], 'Eva opens the project; the draft is not hers to know of')
  team.as('petr')
  assert.deepEqual(await said(), [], 'Petr is named on this event alone')
})

dbTest('people answer, start and take open places for themselves', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  team.as('jana')
  const made = await team.plan({
    attendees: [users.petr], headcount: 2, travel: { there: { minutes: 30, fromLocation: 'Depot' }, back: null },
  })
  team.as('petr')
  const forPetr = await team.detail(made.id)
  assert.deepEqual([forPetr.canAnswer, forPetr.canTake], [true, false])
  await team.call('POST', `${EVENTS}/${made.id}/answer`, { answer: 'declined', note: 'At the dentist' })
  assert.deepEqual((await team.bells('jana')).map((bell) => [bell.reason, bell.note]), [['declined', 'At the dentist']])
  team.as('jana')
  const plan = await team.schedule()
  assert.ok(plan.checks.some((check) => check.kind === 'declined' && check.eventId === made.id))
  const way = team.eventsIn(plan).find((event) => event.shiftId === made.id)!
  assert.deepEqual(way.answers, [{ userId: users.petr, answer: 'declined' }], 'the way there is answered with its shift')
  const rowOf = async (userId: string) =>
    (await team.call<TeamCalendarWeek>('GET', `/api/v1/comms/calendar/team-week?${WEEK}`)).data.people
      .find((person) => person.userId === userId)!
  assert.deepEqual((await rowOf(users.petr)).events.map((event) => event.free), [true, true], 'and takes none of his time')

  team.as('eva')
  const forEva = await team.detail(made.id)
  assert.deepEqual([forEva.canAnswer, forEva.canTake], [false, true])
  assert.equal((await team.call('POST', `${EVENTS}/${made.id}/answer`, { answer: 'accepted' })).status, 404,
    'somebody not on a shift does not answer it')
  assert.equal((await team.call('POST', `${EVENTS}/${made.id}/take`)).status, 200)
  assert.deepEqual((await team.bells('jana')).map((bell) => bell.reason).sort(), ['declined', 'taken'])
  await team.call('POST', `${EVENTS}/${made.id}/progress`, { progress: 'started' })
  const started = (await team.detail(made.id)).event.answers!.find((answer) => answer.userId === users.eva)!
  assert.ok(started.startedAt && started.answer === 'accepted' && !started.finishedAt)

  // Moving the shift asks again, except whoever has started.
  team.as('jana')
  await team.call('PATCH', `${EVENTS}/${made.id}`, { start: at('10:00') })
  assert.deepEqual((await team.detail(made.id)).event.answers?.map((answer) => answer.userId), [users.eva])
  team.as('adam')
  const full = await team.plan({ attendees: [users.petr, users.eva], headcount: 2, start: at('17:00'), end: at('18:00') })
  assert.equal((await team.call('POST', `${EVENTS}/${full.id}/take`)).status, 400, 'no place is left')

  // Two people reach for the last place at once: one gets it.
  const last = await team.plan({ attendees: [], headcount: 1, start: at('19:00'), end: at('20:00') })
  const answers = await Promise.all([
    team.tool('petr', 'nessie_calendar_shift_respond', { eventId: last.id, action: 'take' }),
    team.tool('eva', 'nessie_calendar_shift_respond', { eventId: last.id, action: 'take' }),
  ])
  assert.equal(answers.filter((answer) => answer.error).length, 1)
  assert.equal((await team.detail(last.id)).event.attendees.length, 1)
})

dbTest('a shift leads to what it is for, as far as each reader may open it, and nothing crosses teams', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  const project = await team.makeProject('Hillside', ['jana'])
  const task = await team.prisma.task.create({ data: {
    organizationId: team.orgId, projectId: project, title: 'Fit the inverter', createdByUserId: users.jana,
  } as never })
  team.as('jana')
  const made = await team.plan({ taskId: task.id, attendees: [users.petr] })
  assert.deepEqual([made.task?.title, made.project?.name], ['Fit the inverter', 'Hillside'], 'a ticket brings its project')
  const linked = async (query: string) =>
    (await team.call<CalendarLinked>('GET', `/api/v1/comms/calendar/linked?${query}`)).data
  assert.deepEqual((await linked(`task=${task.id}`)).events.map((event) => event.id), [made.id])
  assert.deepEqual((await linked(`project=${project}`)).events.map((event) => event.id), [made.id])
  assert.deepEqual((await linked(`person=${users.petr}`)).events.map((event) => event.id), [made.id])
  assert.deepEqual((await linked(`person=${users.petr}&when=past`)).events, [])

  // Time somebody set aside on their own calendar is planned for them too, and answered to nobody else.
  team.as('petr')
  const own = await team.plan({ kind: 'block', title: 'Read the drawings', attendees: [], start: at('20:00'), end: at('21:00') }, 'mine')
  assert.deepEqual((await linked(`person=${users.petr}`)).events.map((event) => event.id), [made.id, own.id])
  team.as('jana')
  assert.deepEqual((await linked(`person=${users.petr}`)).events.map((event) => event.id), [made.id])
  assert.equal((await team.call('GET', `/api/v1/comms/calendar/linked?task=${task.id}&project=${project}`)).status, 400)

  // Petr is on the shift and cannot open the project: he sees the shift, and no name of the project or the ticket.
  team.as('petr')
  const forPetr = await team.detail(made.id)
  assert.equal(forPetr.event.title, 'Roof install')
  assert.ok(!JSON.stringify(forPetr).includes('Hillside') && !JSON.stringify(forPetr).includes('inverter'))
  assert.equal((await team.call('GET', `/api/v1/comms/calendar/linked?project=${project}`)).status, 404)

  // A project's own calendar: Petr is named on its event, so he reads that event and not the calendar.
  team.as('jana')
  const calendar = (await team.call<NessieCalendar>('POST', '/api/v1/comms/calendars',
    { kind: 'project', name: 'Hillside plan', projectId: project })).data
  const inProject = await team.plan({ title: 'Survey', attendees: [users.petr], start: at('16:00'), end: at('17:00') }, calendar.id)
  team.as('petr')
  assert.deepEqual((await team.schedule()).mine.map((event) => event.title), ['Survey'])
  const survey = await team.detail(inProject.id)
  assert.deepEqual([survey.calendar.readable, survey.calendar.name, survey.canChange], [false, null, false])
  team.as('eva')
  assert.equal((await team.call('GET', `${EVENTS}/${inProject.id}`)).status, 404, 'Eva is neither in the project nor on it')

  // Another team reads and writes none of it, Petr in his other team included.
  for (const [name, selected] of [['outsider', team.otherTeamId], ['petr', team.otherTeamId]] as const) {
    team.as(name, selected)
    assert.equal((await team.call('GET', `${EVENTS}/${made.id}`)).status, 404)
    assert.equal((await team.call('PATCH', `${EVENTS}/${made.id}`, { title: 'Taken over' })).status, 404)
    assert.equal((await team.call('POST', `${EVENTS}/${made.id}/answer`, { answer: 'accepted' })).status, 404)
    assert.deepEqual(team.eventsIn(await team.schedule()), [])
    assert.deepEqual((await linked(`person=${users.petr}`)).events, [])
    assert.deepEqual((await team.call('POST', '/api/v1/comms/calendar/schedule/publish', { eventIds: [made.id] })).data,
      { published: 0, told: 0 })
  }
})

dbTest('a program plans with the page’s own functions, and what is not a clash is not called one', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  const made = await team.tool('jana', 'nessie_calendar_event_write', {
    action: 'create', calendarId: 'schedule', kind: 'shift', title: 'Roof install', draft: true,
    start: at('07:00'), end: at('15:00'), attendees: [users.petr],
  })
  assert.equal(made.draft, true, JSON.stringify(made))
  const clash = await team.tool('jana', 'nessie_calendar_event_write', {
    action: 'create', calendarId: 'schedule', kind: 'shift', title: 'Boiler', draft: true,
    start: at('14:00'), end: at('16:00'), attendees: [users.petr],
  })
  const range = { from: at('00:00'), to: at('00:00', dayAfter(MONDAY, 7)) }
  const read = await team.tool('jana', 'nessie_schedule_get', range) as unknown as { checks: { kind: string; eventId: string }[] }
  assert.deepEqual(read.checks.filter((check) => check.kind === 'double_booked').map((check) => check.eventId).sort(),
    [made.id, clash.id].sort())
  await team.tool('jana', 'nessie_calendar_event_write', { action: 'change', eventId: clash.id, start: at('15:00'), end: at('17:00') })
  const after = await team.tool('jana', 'nessie_schedule_get', range) as unknown as { checks: { kind: string }[] }
  assert.ok(!after.checks.some((check) => check.kind === 'double_booked'), 'one shift after the other is no clash')

  const crew = await team.tool('jana', 'nessie_schedule_resource_write', { resource: 'crew', action: 'create', name: 'North', members: [users.eva] })
  assert.equal(crew.name, 'North', JSON.stringify(crew))
  assert.match(String((await team.tool('jana', 'nessie_schedule_resource_write', { resource: 'place', action: 'create', name: 'Depot', seats: 4 })).error),
    /seats/, 'a field that is not a place’s is refused by name')
  assert.deepEqual(await team.tool('jana', 'nessie_schedule_write', { action: 'publish', ...range }), { published: 2, told: 1 })
  assert.equal((await team.tool('petr', 'nessie_calendar_shift_respond', { eventId: made.id, action: 'accept' })).id, made.id)
  const whole = await team.tool('petr', 'nessie_calendar_event_get', { eventId: made.id }) as { event: NessieCalendarEvent }
  assert.deepEqual(whole.event.answers?.map((answer) => [answer.userId, answer.answer]), [[users.petr, 'accepted']])
  const linked = await team.tool('eva', 'nessie_calendar_linked_get', { userId: users.petr }) as unknown as CalendarLinked
  assert.equal(linked.events.length, 2)
  await assert.rejects(async () => team.tool('petr', 'nessie_schedule_write', { action: 'publish', ...range }, ['calendar_read']),
    'publishing needs the scope that changes things')
})

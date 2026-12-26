import assert from 'node:assert/strict'
import test from 'node:test'
import type { CalendarPlace, NessieCalendar, NessieCalendarEvent } from '@nessie/schemas'

import { at, calendarTeam, dayAfter, MONDAY } from './calendar-schedule-support.js'

/**
 * How far one person's change or reading reaches, against Postgres
 * (docs/standards/nessie-calendars.md): a series that is moved to another
 * calendar, a calendar that is removed, and what stays with its owner.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const EVENTS = '/api/v1/comms/calendars/events'
const weekly = (weeks: number) => ({ every: 'week', interval: 1, days: ['mon'], until: dayAfter(MONDAY, weeks * 7 - 1) })

dbTest('what is moved to another calendar leaves its series, so no change reaches a calendar its writer cannot open', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  const project = await team.makeProject('Hillside', ['jana'])
  team.as('jana')
  const calendar = (await team.call<NessieCalendar>('POST', '/api/v1/comms/calendars',
    { kind: 'project', name: 'Hillside plan', projectId: project })).data
  const series = async (title: string) => {
    const first = await team.plan({ title, attendees: [users.petr], repeat: weekly(4) })
    return { first, all: team.eventsIn(await team.schedule(MONDAY, 42)).filter((event) => event.title === title)
      .sort((left, right) => left.start.localeCompare(right.start)) }
  }

  const roof = await series('Roof install')
  assert.equal(roof.all.length, 4)
  const alone = roof.all[1]!.id
  await team.call('PATCH', `${EVENTS}/${alone}`, { calendarId: calendar.id, scope: 'one' })
  const moved = await team.detail(alone)
  assert.deepEqual([moved.calendar.id, moved.series, moved.event.repeat], [calendar.id, null, undefined])
  assert.equal((await team.detail(roof.first.id)).series!.count, 3)

  const wiring = await series('Wiring')
  await team.call('PATCH', `${EVENTS}/${wiring.all[2]!.id}`, { calendarId: calendar.id, scope: 'following' })
  const [before, after] = [await team.detail(wiring.first.id), await team.detail(wiring.all[3]!.id)]
  assert.deepEqual([before.series!.count, after.series!.count, after.calendar.id], [2, 2, calendar.id])
  assert.notEqual(before.event.seriesId, after.event.seriesId)
  assert.equal((before.event.repeat as { until: string }).until, dayAfter(MONDAY, 7), 'what stays ends where it now ends')

  // Eva changes the team's calendar like everybody, and cannot open the project.
  team.as('eva')
  for (const first of [roof.first.id, wiring.first.id]) {
    assert.equal((await team.call('PATCH', `${EVENTS}/${first}`, { title: 'Changed', scope: 'all' })).status, 200)
    assert.equal((await team.call('DELETE', `${EVENTS}/${first}?scope=all`)).status, 200)
  }
  team.as('jana')
  assert.deepEqual([(await team.detail(alone)).event.title, (await team.detail(wiring.all[3]!.id)).event.title],
    ['Roof install', 'Wiring'])
  assert.equal(team.eventsIn(await team.schedule(MONDAY, 42)).length, 3)
})

dbTest('a removed calendar tells whoever still had a shift on it, and a guest hears of none of it', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  await team.prisma.guestSetup.create({ data: { teamId: team.teamId, userId: users.eva } })
  const project = await team.makeProject('Hillside', ['jana'])
  team.as('jana')
  const calendar = (await team.call<NessieCalendar>('POST', '/api/v1/comms/calendars',
    { kind: 'project', name: 'Hillside plan', projectId: project })).data
  await team.plan({ attendees: [users.petr], repeat: weekly(2) }, calendar.id)
  await team.plan({ title: 'Tidy up', attendees: [], everyone: true }, calendar.id)
  await team.plan({ title: 'Not said yet', attendees: [users.petr], draft: true }, calendar.id)
  await team.readBells('petr')
  assert.deepEqual(await team.bells('eva'), [], 'the calendar is the team’s, and a guest is in only their projects')
  assert.equal((await team.call('DELETE', `/api/v1/comms/calendars/${calendar.id}`)).status, 200)
  assert.deepEqual((await team.bells('petr')).map((bell) => [bell.reason, bell.count, bell.eventId]), [['removed', 3, null]])
  assert.deepEqual([await team.bells('eva'), await team.bells('jana')], [[], []])
})

dbTest('somebody’s own calendar stays theirs: its journeys teach nobody, and a shift put on it is no shift', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  team.as('jana')
  const place = async (name: string) =>
    (await team.call<CalendarPlace>('POST', '/api/v1/comms/calendar/places', { name })).data.id
  const [depot, site] = [await place('Depot'), await place('Hillside 4')]
  team.as('petr')
  const own = await team.plan({ kind: 'journey', title: 'Fetch my bike', attendees: [], fromPlaceId: depot, placeId: site,
    start: at('18:00'), end: at('18:40') }, 'mine')
  assert.equal((await team.schedule()).travel.length, 1)
  team.as('jana')
  assert.deepEqual((await team.schedule()).travel, [], 'how long Petr took in his own time is his to know')

  team.as('petr')
  const shift = await team.plan({
    attendees: [users.petr, users.eva], travel: { there: { minutes: 30, fromLocation: 'Depot' }, back: null },
  })
  await team.readBells('eva')
  const kept = await team.call<NessieCalendarEvent>('PATCH', `${EVENTS}/${shift.id}`, { calendarId: own.calendarId })
  assert.deepEqual([kept.status, kept.data.kind, kept.data.attendees], [200, 'event', []])
  assert.equal(await team.prisma.nessieCalendarEvent.count({ where: { shiftId: shift.id } }), 0, 'and it has no journeys')
  assert.deepEqual((await team.bells('eva')).map((bell) => bell.reason), ['removed'])
})

dbTest('a repeating shift counts only the days its reader can open', async (t) => {
  const team = await calendarTeam(t)
  const { users } = team
  team.as('jana')
  const first = await team.plan({ draft: true, attendees: [users.petr], repeat: weekly(3) })
  await team.call('PATCH', `/api/v1/comms/calendars/${first.calendarId}`, { planners: { only: true, userIds: [users.jana] } })
  await team.call('POST', '/api/v1/comms/calendar/schedule/publish',
    { from: at('00:00'), to: at('00:00', dayAfter(MONDAY, 14)) })
  assert.equal((await team.detail(first.id)).series!.count, 3)
  team.as('petr')
  const forPetr = (await team.detail(first.id)).series!
  assert.deepEqual([forPetr.count, forPetr.lastStart], [2, at('07:00', dayAfter(MONDAY, 7))])
  assert.equal((await team.detail(forPetr.nextId!)).series!.nextId, null, 'the third is a draft, and not said to be there')
})

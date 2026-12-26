/** The events Google or Microsoft would have returned, as each choice lets the reader see them. */
const providerWeek = (from) => {
  const first = new Date(from)
  const time = (day, hours, minutes = 0) => {
    const date = new Date(first)
    date.setDate(date.getDate() + day)
    date.setHours(hours, minutes, 0, 0)
    return date.toISOString()
  }
  const date = (day) => {
    const value = new Date(first)
    value.setDate(value.getDate() + day)
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  }
  return {
    self: [{ id: 's1', start: time(2, 19, 30), end: time(2, 21), allDay: false, title: "Parents' evening", location: 'Room 12' }],
    everything: [
      { id: 'e0', start: time(0, 8, 15), end: time(0, 8, 45), allDay: false, title: 'School run', location: "St Mary's" },
      { id: 'e1', start: time(1, 15, 30), end: time(1, 17, 15), allDay: false, title: 'Football practice', location: 'Rec ground' },
      { id: 'e2', start: time(2, 17), end: time(2, 18), allDay: false, title: 'Swimming lift' },
      { id: 'e3', start: time(2, 17, 30), end: time(2, 18, 30), allDay: false, title: 'Work call' },
      { id: 'e4', start: date(4), end: date(5), allDay: true, title: 'Away in Brno' },
    ],
    busy: [
      { id: 'e0', start: time(1, 10), end: time(1, 12), allDay: false },
      { id: 'e1', start: time(3, 14), end: time(3, 16), allDay: false },
    ],
  }
}

/** Puts those events where a local server could only answer `unavailable`. */
export const fillProviderAnswers = (week) => {
  const answers = providerWeek(week.from)
  for (const person of week.people) {
    if (person.calendar !== 'unavailable') continue
    person.calendar = 'connected'
    person.events = person.self ? answers.self : answers[person.sharing] ?? []
    if (person.connections) {
      person.connections = person.connections.map((connection) =>
        connection.state === 'unavailable' ? { ...connection, state: 'connected' } : connection)
    }
  }
  return week
}

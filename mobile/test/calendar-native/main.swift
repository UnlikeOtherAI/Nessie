import Foundation

// The words belong to the app; these checks need none of them.
func localizedText(_ key: String, table: String) -> String { key }
func chatLocale() -> Locale { Locale(identifier: "en-GB") }
func L(_ key: String) -> String { key }

var checks = 0
func expect(_ holds: Bool, _ what: String, line: Int = #line) {
  checks += 1
  guard holds else {
    print("line \(line): \(what)")
    exit(1)
  }
}
func expectEqual<Value: Equatable>(_ left: Value, _ right: Value, _ what: String = "", line: Int = #line) {
  expect(left == right, "\(what) got \(left), wanted \(right)", line: line)
}

do {
  let there = PlanFields(kind: "journey", personal: false, leg: "there")
  let back = PlanFields(kind: "journey", personal: false, leg: "back")
  let separate = PlanFields(kind: "journey", personal: false)
  expect(there.editableStart && !there.editableEnd && !there.people, "The shift fixes arrival")
  expect(!back.editableStart && back.editableEnd && !back.people, "The shift fixes departure")
  expectEqual(there.lead, "field.driver")
  expect(separate.editableStart && separate.editableEnd && separate.people, "Independent journey")
}

do {
  var copy = CalendarWeekCopy()
  copy.toggle(2)
  copy.toggle(3)
  copy.finish(1, count: 4)
  copy.finish(2, count: nil)
  copy.toggle(1)
  expectEqual(copy.chosen, [3], "Only the unattempted week stays selected")
  expectEqual(copy.unconfirmed, 2)
  expectEqual(copy.completed, [1: 4])
  copy.toggle(2)
  copy.finish(2, count: 0)
  copy.toggle(2)
  expectEqual(copy.chosen, [3], "Even a confirmed empty week is complete")
  expectEqual(copy.completed, [1: 4, 2: 0])
  expectEqual(copy.unconfirmed, nil)
  expectEqual(CalendarWeekCopy().chosen, [1])
}

do {
  let mailOnly = ChatValue.object([
    "provider": .string("google"), "available": .flag(true), "approvedCapabilities": .array([.string("gmail.read")])
  ])
  let calendar = ChatValue.object([
    "provider": .string("google"), "available": .flag(true), "approvedCapabilities": .array([.string("calendar.read")])
  ])
  let outlook = ChatValue.object(["provider": .string("microsoft"), "available": .flag(true)])
  let disabled = ChatValue.object(["provider": .string("microsoft"), "available": .flag(false)])
  let slack = ChatValue.object(["provider": .string("slack"), "available": .flag(true)])
  func choices(_ list: [ChatValue]) -> [String] {
    ClientsConnections.offeredCalendars(.object(["providers": .array(list)]))
  }
  expectEqual(choices([mailOnly, outlook]), ["microsoft"])
  expectEqual(choices([mailOnly, disabled, slack]), [])
  expectEqual(choices([calendar, outlook]), ["google", "microsoft"])
}

do {
  let empty = ChatValue.object(["accounts": .array([])])
  let account = ChatValue.object(["id": .string("provider"), "state": .string("needs_permission")])
  let linked = ChatValue.object(["accounts": .array([account])])
  expect(PlanAround.accounts(in: nil, checking: false) == nil, "A failed read does not offer a personal calendar")
  expect(PlanAround.accounts(in: empty, checking: true) == nil, "Wait for the account check")
  expectEqual(PlanAround.accounts(in: empty, checking: false), [], "A confirmed empty account list permits setup")
  expectEqual(PlanAround.accounts(in: linked, checking: false), [account], "Keep a calendar needing permission")
}

do {
  var empty = PlanCustomerResults(query: "Casey")
  empty.include(.object(["scopes": .array([])]))
  expect(!empty.hasDirectory && !empty.failed, "An unconfigured team has no directory to search")
  empty.include(.object(["scopes": .array([.object(["status": .string("ready")])])]))
  empty.include(.object(["scopes": .array([])]))
  expect(empty.hasDirectory && empty.matches.isEmpty && !empty.failed, "A ready directory had no matches")

  var search = PlanCustomerResults(query: "Casey")
  search.include(.object(["scopes": .array([.object(["status": .string("CRM_MAPPING_INVALID")])])]))
  expect(search.failed && search.matches.isEmpty, "An unavailable CRM is not an empty directory")
  let customers: [ChatValue] = ["people", "companies"].map { object in
    .object(["id": .string("abc/one"), "provider": .string("deepcrm"), "teamId": .string("team"),
             "objectId": .string(object), "displayName": .string("Casey")])
  }
  search.include(.object(["records": .array(customers)]))
  expect(search.failed && search.matches.count == 2, "Other matches remain available alongside retry")
  let person = search.matches[0].id
  expect(search.matches[1].id != person, "Matching IDs on different objects are different customers")
  expectEqual(person.recordPath, "/api/v1/comms/crm-records/objects/deepcrm/team/objects/people/records/abc%2Fone")
  expectEqual(person.address, "/comms/records/deepcrm/team/people/abc%2Fone")
  let response = ChatValue.object(["record": customers[0], "schema": customers[0]])
  expect(person.scope.accepts(response, id: person.record), "The linked record's name is available")
  expect(!search.matches[1].id.scope.accepts(response, id: person.record), "Never borrow another object's name")
}

do {
  let first = ChatValue.object(["id": .string("first"), "archivedAt": .null])
  let second = ChatValue.object(["id": .string("second"), "viewerCanWrite": .flag(true)])
  let archived = ChatValue.object(["id": .string("old"), "archivedAt": .string("2026-11-01")])
  let readOnly = ChatValue.object(["id": .string("first"), "viewerCanWrite": .flag(false)])
  expect(CalendarProjects([first, second]).allows("first"), "A project can be selected")
  let refreshed = CalendarProjects([second, readOnly, archived])
  expectEqual(refreshed.open.map { $0.id }, ["second"], "Only projects you can change")
  expect(!refreshed.allows("first"), "Losing write access cannot turn a project calendar into a team calendar")
  expect(!CalendarProjects([]).allows("first"), "A missing project blocks submission")
  expect(refreshed.allows("") && refreshed.allows("second"), "Choose the team or another project")
}

do {
  var failures = CalendarSaveFailures()
  failures.record("person.workingHours", saved: false)
  failures.record("clock.timeZone", saved: true)
  expect(failures.contains("person.workingHours"), "Changing time zone cannot resolve refused hours")
  failures.record("clock.timeZone", saved: false)
  failures.record("person.workingHours", saved: true)
  expect(!failures.contains("person.workingHours"), "A successful retry clears the hours warning")
  expect(failures.contains("clock.timeZone"), "A refused time zone is still unsaved")
}

// The rules are the web's (`admin/test/calendar-plan.test.ts`) and Android's (`CalendarPlanTest.kt`).
guard let monday = ClientsCalendarClock.date("2026-12-07") else { exit(1) }
let now = hour(7)

func day(_ offset: Int) -> Date { ClientsCalendarClock.add(offset, to: monday) }
func hour(_ hour: Int, _ offset: Int = 0) -> Date { ClientsCalendarClock.hour(hour, of: day(offset)) }
func at(_ value: Int, _ offset: Int = 0) -> String { hour(value, offset).ISO8601Format() }
func json(_ text: String) -> ChatValue {
  guard let value = try? JSONDecoder().decode(ChatValue.self, from: Data(text.replacingOccurrences(of: "'", with: "\"").utf8))
  else {
    print("not JSON: " + text)
    exit(1)
  }
  return value
}
func shift(_ id: String, _ from: Int, _ to: Int, _ people: String, _ more: String = "", answers: String = "") -> ChatValue {
  json("{'id':'\(id)','calendarId':'c1','kind':'shift','title':'Fit kitchen','start':'\(at(from))','end':'\(at(to))',"
    + "'allDay':false,'attendees':[\(people)],'answers':[\(answers)],'bookables':[]\(more)}")
}
func entry(_ event: ChatValue) -> PlanEntry {
  guard let entry = CalendarPlan.entry(event, user: "me", now: now) else { exit(1) }
  return entry
}
expectEqual(CalendarMeetingAccess(json("{'refusal':null}")), .ready)
expectEqual(CalendarMeetingAccess(json("{'refusal':'no_provider'}")), .unavailable)
expectEqual(CalendarMeetingAccess.refusal("no_provider"), nil)
for reason in ["not_connected", "needs_permission", "needs_reauthorization", "ambiguous"] {
  expectEqual(CalendarMeetingAccess(json("{'refusal':'\(reason)'}")), .setup(reason))
}
expectEqual(CalendarMeetingAccess(json("{'calendar':'connected'}")), .failed)
expectEqual(CalendarMeetingAccess(json("{'refusal':'other'}")), .failed)
let hours = json("{'timeZone':'\(TimeZone.current.identifier)','days':{" + ClientsCalendarClock.weekdays.map {
  "'\($0)':" + (["sat", "sun"].contains($0) ? "null" : "{'start':'09:00','end':'17:00'}")
}.joined(separator: ",") + "}}")

// A planned shift is shown once, and waits for its answer.
do {
  let kept = shift("e1", 8, 16, "'me'")
  let week = json("{'people':[{'self':true,'userId':'me','events':["
    + "{'id':'x1','eventId':'e1','start':'\(at(8))','end':'\(at(16))'},"
    + "{'id':'g1','title':'Dentist','start':'\(at(17))','end':'\(at(18))'}]}],'calendars':[],'items':[],'mine':["
    + "{'id':'e1','kind':'shift','title':'Fit kitchen','start':'\(at(8))','end':'\(at(16))','attendees':['me']}]}")
  let entries = CalendarPlan.own(week, names: .init(untitled: "No title", busy: "Busy", away: "Away"), now: now)
  expectEqual(CalendarPlan.entries(entries, on: monday).map(\.title), ["Fit kitchen", "Dentist"])
  expect(entries.first { $0.id == "e1" }?.unanswered == true, "a shift not answered yet says so")
  expect(entries.first { $0.kind == "busy" }?.opens == true, "a connected event opens")
  expect(!CalendarPlan.awaitsAnswer(kept, "somebody", now: now), "only whoever is on it answers")
  expect(!CalendarPlan.awaitsAnswer(kept, "me", now: day(2)), "a shift that is over asks nothing")
}

// The next stretch that holds the time.
do {
  let busy = entry(shift("e1", 9, 16, "'me'"))
  func gap(_ entries: [PlanEntry], days: Int, minutes: Int) -> Range<Date>? {
    CalendarPlan.nextGap(entries, hours: .null, from: now, days: days, minutes: minutes)
  }
  expectEqual(gap([busy], days: 7, minutes: 60), hour(16)..<hour(17))
  expectEqual(gap([busy], days: 7, minutes: 120)?.lowerBound, hour(9, 1))
  expectEqual(gap([busy], days: 1, minutes: 120), nil)
  let draft = entry(shift("e2", 9, 16, "'me'", ",'draft':true"))
  expectEqual(gap([draft], days: 7, minutes: 60)?.lowerBound, hour(9), "a draft takes nobody's time")
}

// A row for everybody, and one for what is still open.
do {
  let schedule = json(
    "{'people':[{'userId':'a','displayName':'Alex'},{'userId':'b','displayName':'Bo'}],'crews':[],'bookables':[]}")
  let event = shift("e1", 8, 16, "'a'", ",'headcount':2")
  let rows = CalendarPlan.rows(schedule, [event], by: "person")
  expectEqual(rows.map(\.id), [ShiftRow.open, "a", "b"])
  expectEqual(rows.map(\.events.count), [1, 1, 0])
  expectEqual(CalendarPlan.openPlaces(event), 1)
  let declined = shift("e2", 8, 16, "'a'", ",'headcount':1", answers: "{'userId':'a','answer':'declined'}")
  expectEqual(CalendarPlan.openPlaces(declined), 1, "nobody is coming")
  expectEqual(CalendarPlan.rows(schedule, [event], by: "crew").map(\.id), [ShiftRow.open, ShiftRow.none])
  // Work with nobody on it is never left off: it has a row, and a journey stands beside its shift.
  let bare = CalendarPlan.rows(schedule, [
    shift("s2", 8, 16, "", ",'headcount':2"), shift("j2", 7, 8, "", ",'shiftId':'s2','leg':'there'"),
    shift("s3", 8, 16, ""), shift("j3", 7, 8, "", ",'shiftId':'s3','leg':'there'"), shift("s4", 8, 16, "'gone'")
  ], by: "person")
  expectEqual(bare.map(\.id), [ShiftRow.open, ShiftRow.none, "a", "b"])
  expectEqual(bare.map { $0.events.map(\.id) }, [["s2", "j2"], ["s3", "j3", "s4"], [], []])
}

// Time counted twice on the clock is counted once.
expectEqual(CalendarPlan.plannedMinutes(
  [shift("e1", 8, 12, "'a'", ",'breakMinutes':30"), shift("e2", 11, 14, "'a'")], user: "a", in: monday..<day(1)), 330)

// A clash with another calendar is found for whoever is coming.
do {
  let event = shift("e1", 8, 16, "'a','b'", answers: "{'userId':'b','answer':'declined'}")
  let dentist = "'id':'g1','start':'\(at(9))','end':'\(at(10))'"
  let week = [json("{'userId':'a','events':[{\(dentist)}]}"), json("{'userId':'b','events':[{\(dentist)}]}")]
  expectEqual(CalendarPlan.busyChecks([event], everyone: ["a", "b"], week: week).map { $0["userId"].text }, ["a"])
  let free = [json("{'userId':'a','events':[{\(dentist),'free':true}]}")]
  expect(CalendarPlan.busyChecks([event], everyone: ["a"], week: free).isEmpty, "time marked free is no clash")
  // The way there caught in the same clash marks the journey, and a list says it once.
  let way = shift("j1", 8, 10, "'a'", ",'shiftId':'e1','leg':'there'")
  let both = CalendarPlan.busyChecks([way, event], everyone: ["a", "b"], week: week)
  expectEqual(both.map { $0["eventId"].text }, ["e1", "j1"])
  expectEqual(CalendarPlan.listed(both).map { $0["eventId"].text }, ["e1"])
  // A month's day names the shift, and a journey only on a day its shift is not on.
  let entries = [way, event].compactMap { CalendarPlan.entry($0, user: "a", now: now) }
  expectEqual(CalendarPlan.work(entries).map(\.id), ["e1"])
  expectEqual(CalendarPlan.work(Array(entries.prefix(1))).map(\.id), ["j1"])
}

func form(_ kind: String = "shift") -> PlanForm {
  var form = PlanForm(kind: kind, calendar: "c1", start: hour(8), end: hour(16))
  form.title = "Fit kitchen"
  return form
}
func with(_ form: PlanForm, _ change: (inout PlanForm) -> Void) -> PlanForm {
  var next = form
  change(&next)
  return next
}

// A crew brings its people, and takes the ones before it away.
do {
  let around = PlanAround(schedule: json(
    "{'calendars':[],'people':[],'places':[],'travel':[],'bookables':[],'crews':["
      + "{'id':'x','members':['a','b'],'leadUserId':'a','bookableIds':['van']},"
      + "{'id':'y','members':['c'],'leadUserId':null,'bookableIds':[]}]}"))
  let first = around.with(crew: "x", with(form()) { $0.attendees = ["z"] })
  expectEqual(first.attendees, ["a", "b", "z"])
  expectEqual(first.lead, "a")
  expectEqual(first.bookables, ["van"])
  let second = around.with(crew: "y", first)
  expectEqual(second.attendees, ["c", "z"])
  expect(second.bookables.isEmpty, "the first crew's van goes with it")
  let none = around.with(crew: "", first)
  expectEqual(none.attendees, ["z"], "without a crew only the people named one by one are left")
  expectEqual(none.lead, "")
  expect(none.bookables.isEmpty, "and none of what the crew took")
}

// What is still missing.
do {
  let whole = form()
  expectEqual(whole.problem(personal: false), nil)
  expectEqual(with(whole) { $0.title = " " }.problem(personal: false), "title")
  expectEqual(with(whole) { $0.end = $0.start }.problem(personal: false), "time")
  let nowhere = PlanTravel(isOn: true, minutes: "0")
  expectEqual(with(whole) { $0.there = nowhere }.problem(personal: false), "travel")
  expectEqual(with(form("event")) { $0.there = nowhere }.problem(personal: false), nil, "an event asks for no travel")
  let weekly = with(whole) { $0.repeats.every = "week" }
  expectEqual(weekly.problem(personal: false), nil)
  expectEqual(with(weekly) { $0.repeats.days = [] }.problem(personal: false), "repeat")
  expectEqual(with(weekly) { $0.repeats.until = monday }.problem(personal: false), "repeat")
  expectEqual(with(whole) { $0.headcount = "two" }.problem(personal: false), "other")
}

// What is sent: what that kind has, and only what changed.
do {
  let named = with(form()) {
    $0.attendees = ["a"]
    $0.headcount = "2"
    $0.lead = "a"
  }
  let body = named.body(personal: false, draft: true)
  expectEqual(body["headcount"], .number(2))
  expectEqual(body["draft"], .flag(true))
  let own = with(named) { $0.kind = "block" }.body(personal: true, draft: true)
  expectEqual(own["attendees"], .array([]), "nobody else on one's own calendar")
  expectEqual(own["headcount"], .null)
  expectEqual(own["draft"], nil)
  expect(form().patch(from: form(), personal: false, scope: "one", publish: false).isEmpty, "nothing changed")
  let moved = with(form()) { $0.move(to: hour(9)) }
    .patch(from: form(), personal: false, scope: "following", publish: false)
  expectEqual(Set(moved.keys), ["start", "end", "scope"])
  expectEqual(moved["end"], .string(at(17)), "the length is kept")
}

// The form of an event that is there says the same event again.
do {
  let detail = json("{'event':{'id':'e1','calendarId':'c1','kind':'shift','title':'Fit kitchen','start':'\(at(8))',"
    + "'end':'\(at(16))','allDay':false,'attendees':['a'],'headcount':2,'breakMinutes':30,"
    + "'place':{'id':'p1','name':'Site'},'bookables':[{'id':'van'}],'repeat':null},"
    + "'journeys':[{'id':'j1','leg':'there','start':'\(at(7))','end':'\(at(8))','fromLocation':'Depot','distanceKm':12.5}]}")
  guard let kept = PlanForm(detail: detail) else { exit(1) }
  expectEqual(kept.place, "p1")
  expectEqual(kept.there, PlanTravel(isOn: true, minutes: "60", location: "Depot", km: "12.5"))
  expect(!kept.back.isOn, "no way back was planned")
  expect(kept.patch(from: kept, personal: false, scope: "one", publish: false).isEmpty, "opened and saved is no change")
}

// A repeat on its own day follows a new start; one on more days keeps them.
do {
  let weekly = with(form()) { $0.repeats.every = "week" }
  expectEqual(with(weekly) { $0.move(to: hour(8, 1)) }.repeats.days, ["tue"])
  let both = with(weekly) { $0.repeats.days = ["mon", "thu"] }
  expectEqual(with(both) { $0.move(to: hour(8, 1)) }.repeats.days, ["mon", "thu"])
}

// The bell opens the shift, or the calendar when it is gone.
expectEqual(ChatAlertRoute.destination(json("{'kind':'calendar_shift','calendarShift':{'eventId':'e1'}}")),
            "/calendar/events/e1")
expectEqual(ChatAlertRoute.destination(json("{'kind':'calendar_shift','calendarShift':{'eventId':null}}")), "/calendar")

// A shared item opens in the recipient's Docs. Older alerts still open the list.
expectEqual(ChatAlertRoute.destination(json("{'kind':'knowledge_shared','knowledgePageId':'p1'}")),
            "/knowledge-base/shared-with-me?pageId=p1")
expectEqual(ChatAlertRoute.destination(json("{'kind':'knowledge_shared'}")), "/knowledge-base/shared-with-me")

// A returned email opens the mailbox it left from, or the customer's conversation it answered.
expectEqual(ChatAlertRoute.destination(json("{'kind':'mail_delivery','commsConversationId':null,"
  + "'mailDelivery':{'source':'mailbox','accountId':'a1'}}")), "/channels/inbox/mail/mailbox/a1")
expectEqual(ChatAlertRoute.destination(json("{'kind':'mail_delivery','commsConversationId':'c1',"
  + "'mailDelivery':{'source':'mailbox','accountId':'a1'}}")), "/comms/conversations/c1")
expectEqual(ChatAlertRoute.destination(json("{'kind':'mail_delivery','mailDelivery':null}")), "/channels/inbox")

// The working time left today.
do {
  let busy = entry(shift("e1", 9, 12, "'me'"))
  expectEqual(CalendarPlan.freeMinutes([busy], hours: hours, on: monday, now: now), 300)
  expectEqual(CalendarPlan.freeMinutes([busy], hours: hours, on: day(5), now: now), nil, "not a working day")
}

// Tickets still waiting for time: late, then due within the week, then the rest.
do {
  let tickets = json("[{'id':'t1','dueDate':'2026-12-01'},{'id':'t2','dueDate':'2026-12-09'},{'id':'t3'},"
    + "{'id':'t4','dueDate':'2026-12-09'},{'id':'t5','status':'done'}]").items
  let planned = [shift("e1", 9, 12, "'me'", ",'task':{'id':'t4'}")]
  let groups = CalendarPlan.ticketsToPlan(tickets, planned: planned, now: now)
  expectEqual(groups.mapValues { $0.map(\.id) }, ["late": ["t1"], "due": ["t2"], "later": ["t3"]])
}

// The days a view covers, and the weeks a day is chosen from.
do {
  func range(_ view: String, _ day: String) -> PlanRange { PlanRange(["view": view, "day": day]) }
  let keys = { (days: [Date]) in [days.first, days.last].compactMap { $0.map(ClientsCalendarClock.dayKey) } }
  expectEqual(range("agenda", "2026-12-10").view, "day", "a view nobody has is the usual one")
  expectEqual(keys(range("day", "2026-12-10").weeks), ["2026-12-07", "2026-12-13"])
  expectEqual(keys(range("month", "2026-12-10").weeks), ["2026-11-30", "2027-01-03"])
  expectEqual(range("month", "2026-12-10").days.count, 31)
  expectEqual(keys(range("list", "2026-12-10").days), ["2026-12-10", "2027-01-06"])
  let next = range("month", "2027-01-31").move(1)
  expectEqual(ClientsCalendarClock.dayKey(next), "2027-02-28", "a shorter month ends on its last day")
  expectEqual(["day", "week", "month", "list"].map { range($0, "2026-12-10").showsToday(now) }, [false, true, true, false])
  expectEqual(range("list", "2026-12-07").showsToday(now), true, "a list that starts today")
  expectEqual(range("week", "2026-12-10").newDay(now), monday, "today, while it is on screen")
  expectEqual(range("month", "2026-12-10").newDay(now), day(3), "the chosen day")
}

// Days beside each other, each as the hours worth drawing.
do {
  let alone = PlanAxis([monday], timed: [])
  expectEqual([alone.from, alone.until], [7, 18])
  expectEqual(alone.marks, [hour(9), hour(12), hour(15)])
  let night = PlanAxis([monday, day(1)], timed: [hour(22)..<hour(6, 1)])
  expectEqual([night.from, night.until], [0, 24], "a night shift needs both ends of the day")
  expectEqual(night.at(day(1)), 0.5)
  expectEqual(night.at(hour(12, 1)), 0.75)
  expectEqual(night.only(day(1)).at(hour(12, 1)), 0.5)
  expectEqual(PlanAxis([monday, day(1)], timed: []).at(hour(23)), 0.5, "after hours stands at their edge")
  let board = PlanAxis([monday, day(1), day(2), day(3)], timed: [])
  let shift = board.cells(hour(8, 1), hour(16, 1))
  expectEqual([shift.from, shift.until], [0.25, 0.5], "on a board a shift takes its day whole")
  let away = board.cells(monday, day(2))
  expectEqual([away.from, away.until], [0, 0.5], "two whole days end with the second")
  let late = board.cells(hour(22, 2), hour(6, 3))
  expectEqual([late.from, late.until], [0.5, 1], "a night is on both of its days")
}

// What a shift would run into is asked while it is written, and only for work on a shared calendar.
do {
  let named = with(form()) { $0.attendees = ["a"] }
  expectEqual(named.trying(nil, personal: false)?["attendees"], .array([.string("a")]))
  expectEqual(named.trying(shift("e1", 8, 16, ""), personal: false)?["eventId"], .string("e1"))
  expectEqual(named.trying(nil, personal: true), nil)
  expectEqual(with(named) { $0.kind = "event" }.trying(nil, personal: false), nil)
  expectEqual(with(named) { $0.end = $0.start }.trying(nil, personal: false), nil)
}

// A clash with something on a day not shown is said here.
do {
  let checks = json("[{'eventId':'e1','otherEventId':'e0','repeats':true},{'eventId':'e1','otherEventId':'e2','repeats':true}]")
  expectEqual(CalendarPlan.listed(checks.items, among: ["e1", "e2"]).map { $0["otherEventId"].text }, ["e0"])
}

// The team's month: a day is as full as the share of its working hours that is taken, and says who is away.
do {
  let days = [monday, day(1), day(5)]
  func plan(_ events: String, off: String = "", hours given: ChatValue = hours) -> [TeamMonthDay] {
    TeamMonth.days(.object([
      "userId": .string("a"), "events": json("[\(events)]"), "timeOff": json("[\(off)]"), "workingHours": given
    ]), days)
  }
  func event(_ from: Int, _ to: Int, _ more: String = "") -> String {
    "{'id':'e\(from)','start':'\(at(from))','end':'\(at(to))'\(more)}"
  }
  let busy = plan(event(9, 11, ",'title':'Demo'") + "," + event(10, 13, ",'title':'Fitting'"))
  expectEqual(busy.map(\.minutes), [240, 0, 0], "a stretch taken twice is taken once")
  expectEqual(busy[0].taken, 0.5)
  expectEqual(busy[0].titles, ["Demo", "Fitting"])
  expectEqual(busy.map(\.off), [false, false, true], "Saturday is not worked")
  expectEqual(plan("", hours: .null).map(\.off), [false, false, false], "nobody is said not to work who set no hours")
  expectEqual(plan(event(9, 17, ",'free':true"))[0].minutes, 0, "time marked free is free")
  expectEqual(plan("", off: event(9, 17)).map(\.away), [.whole, nil, nil], "the working hours are the day")
  expectEqual(plan("", off: event(13, 17))[0].away, .part)
  let holiday = plan("{'id':'h','start':'2026-12-07','end':'2026-12-09','allDay':true,'away':true,'title':'Holiday'}")
  expectEqual(holiday.map(\.away), [.whole, .whole, nil])
  expectEqual(holiday[0].minutes, 0, "being away is not being busy")
  let fair = plan("{'id':'f','start':'2026-12-08','end':'2026-12-09','allDay':true,'title':'Trade fair'}")
  expectEqual(fair.map(\.allDay), [false, true, false])
  expectEqual(TeamMonth.free([hour(9)..<hour(11), hour(15)..<hour(17)], days).map(\.minutes), [240, 0, 0])
}

// Whole days written in another zone are the same days of the reader's own; what has an hour keeps it.
do {
  func span(_ hours: Double, allDay: Bool = true) -> Range<Date>? {
    let ends = [day(0), day(2)].map { $0.addingTimeInterval(hours * 3600).ISO8601Format() }
    return ClientsCalendarClock.range(json("{'start':'\(ends[0])','end':'\(ends[1])','allDay':\(allDay)}"))
  }
  for hours in [-1.0, 5, 11, 0] { expectEqual(span(hours), day(0)..<day(2)) }
  expectEqual(span(-1, allDay: false)?.lowerBound, day(0).addingTimeInterval(-3600))
}

// The month names who is away once, wherever the absence is kept, and folds a shift's journeys into it.
do {
  let calendars = [json("{'id':'c1','kind':'team','events':[{'id':'h','title':'Jo on holiday','away':true,'attendees':['a'],"
    + "'start':'\(at(0))','end':'\(at(0, 1))'},{'id':'j','kind':'journey','shiftId':'s','title':'Drive','start':'\(at(7))','end':'\(at(8))'}]}")]
  let people = [
    json("{'userId':'a','events':[],'timeOff':[{'start':'\(at(0))','end':'\(at(0, 1))'}]}"),
    json("{'userId':'b','events':[{'id':'y','away':true,'start':'\(at(0))','end':'\(at(0, 1))'}],"
      + "'timeOff':[{'start':'\(at(0, 1))','end':'\(at(0, 2))'}]}")
  ]
  let entries = TeamMonth.entries(
    people: people, calendars: calendars, now: now, name: { $0["userId"].text }, untitled: "No title")
  expectEqual(entries.map(\.title), ["b", "b", "Jo on holiday"])
  let route = ClientsCalendarAddress(route: "/calendar?tab=team&view=month&day=2026-12-10")
  expectEqual(route.plan.days.count, 31)
  expectEqual(ClientsCalendarClock.dayKey(route.range.lowerBound), "2026-11-30", "a month reads its whole weeks")
}

print("calendar rules: \(checks) checks pass")

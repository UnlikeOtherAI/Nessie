import NessieUI
import SwiftUI

/// The days on screen, for how much of the calendar the reader looks at.
struct PlanRange: Equatable {
  static let views = ["day", "week", "month"]
  let view: String
  let shown: Date

  init(_ query: [String: String], usual: String = "day") {
    let asked = query["view"] == "list" ? "month" : query["view"] ?? ""
    view = Self.views.contains(asked) ? asked : usual
    shown = ClientsCalendarClock.local.startOfDay(
      for: query["day"].flatMap(ClientsCalendarClock.date) ?? Date())
  }

  var first: Date {
    switch view {
    case "week": return ClientsCalendarClock.monday(of: shown)
    case "month":
      let calendar = ClientsCalendarClock.local
      return calendar.date(from: calendar.dateComponents([.year, .month], from: shown)) ?? shown
    default: return shown
    }
  }
  var end: Date { move(1) }
  var span: Range<Date> { first..<end }
  var days: [Date] {
    let count = ClientsCalendarClock.local.dateComponents([.day], from: first, to: end).day ?? 1
    return (0..<max(1, count)).map { ClientsCalendarClock.add($0, to: first) }
  }

  /// The start of the range `steps` on: a day, a week or a month at a time.
  func move(_ steps: Int) -> Date {
    if view == "month" { return ClientsCalendarClock.local.date(byAdding: .month, value: steps, to: first) ?? first }
    return ClientsCalendarClock.add(view == "week" ? 7 * steps : steps, to: first)
  }

  var heading: String {
    switch view {
    case "week": return PlanClock.week(first)
    case "month": return PlanClock.month(first)
    default: return PlanClock.long(first)
    }
  }
}

/// The four parts of the calendar: the reader's own days, the team's time, the shifts, and what they are made of.
struct CalendarTabs: View {
  let route: ClientsRoute
  let current: String
  let navigate: (String) -> Void

  var body: some View {
    NessieTabStrip(selection: Binding(get: { current }, set: { next in
      // The day stays: another part of the same day is the next question.
      if next != current { navigate(ClientsLink.path(["calendar"], query: ["tab": next, "day": route.query["day"]])) }
    }), tabs: CalendarSection.tabs.map { NessieTab($0, planText("tab." + $0)) })
  }
}

/// Which days: how many at once, the one shown, and the way back and on.
struct PlanDates: View {
  let range: PlanRange
  let change: ([String: String?]) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSegmentedControl(
        planText("view.label"), selection: Binding(get: { range.view }, set: { change(["view": $0]) }),
        options: PlanRange.views.map { NessieOption($0, planText("view." + $0)) })
      NessieDateField(range.heading, selection: Binding(get: { range.shown }, set: { show($0) }))
    }
    .nessiePageMargin()
    NessieChipStrip {
      NessieChip(planText("step.\(range.view).back"), icon: .chevronLeft) { show(range.move(-1)) }
      NessieChip(planText("today")) { change(["day": nil]) }
      NessieChip(planText("step.\(range.view).on"), icon: .chevronRight) { show(range.move(1)) }
    }
  }

  private func show(_ day: Date) { change(["day": ClientsCalendarClock.dayKey(day)]) }
}

/// One thing on somebody's day: when, what, where and with whom, opening its page.
struct PlanRow: View {
  let entry: PlanEntry
  /// The day the row stands under; nil says the day itself.
  var day: Date?
  let people: [ChatValue]
  let reader: String
  var warning: String?
  let open: (PlanEntry) -> Void

  private var missing: Int { entry.event.map(CalendarPlan.openPlaces) ?? 0 }
  private var accessory: NessieRowAccessory {
    if entry.draft { return .pill(planText("draft")) }
    if entry.done { return .pill(planText("ticket.done"), tone: .success) }
    return entry.opens ? .chevron : .none
  }
  private var line: String {
    var seen = Set<String>()
    let parts = [
      PlanClock.on(entry, day), entry.place, entry.event.map { planNames($0, people, reader: reader) } ?? "",
      entry.event?["crew"]["name"].text ?? ""
    ]
    return parts.filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty && seen.insert($0).inserted }
      .joined(separator: " · ")
  }

  var body: some View {
    let marks = [
      entry.unanswered ? planText("mark.unanswered") : nil, entry.declined ? planText("standing.declined") : nil,
      missing > 0 ? planCount("mark.open", missing) : nil, warning
    ].compactMap { $0 }
    NessieListRow(
      entry.title, subtitle: ([line] + marks).joined(separator: "\n"),
      leading: .icon(planIcon(entry.kind), tone: warning != nil || missing > 0 ? .warning : planTone(entry)),
      accessory: accessory, subtitleLines: 2 + marks.count * 2, action: entry.opens ? { open(entry) } : nil)
      .accessibilityValue(planText("kind." + entry.kind))
  }
}

/// One of several, chosen from a list that opens over the page. An empty value is none of them.
struct PlanChoice: View {
  let label: String
  let value: String
  let options: [NessieOption<String>]
  var none: String?
  var icon: NessieIconName?
  let choose: (String) -> Void
  @State private var picking = false

  var body: some View {
    let all = (none.map { [NessieOption("", $0)] } ?? []) + options
    NessieListRow(
      label, subtitle: all.first { $0.value == value }?.title ?? none, leading: icon.map { .icon($0) } ?? .none,
      accessory: .chevron
    ) { picking = true }
      .nessieSelectSheet(label, isPresented: $picking, options: all, selection: Binding(
        get: { value }, set: { if let next = $0, next != value { choose(next) } }), emptyTitle: none ?? "")
  }
}

/// Any number of several, said once: when the list over the page is closed.
struct PlanChoices: View {
  let label: String
  let values: [String]
  let options: [NessieOption<String>]
  let none: String
  var icon: NessieIconName?
  let choose: ([String]) -> Void
  @State private var picking = false
  @State private var picked: Set<String> = []

  var body: some View {
    let chosen = options.filter { values.contains($0.value) }.map(\.title).joined(separator: ", ")
    NessieListRow(
      label, subtitle: chosen.isEmpty ? none : chosen, leading: icon.map { .icon($0) } ?? .none, accessory: .chevron
    ) {
      picked = Set(values)
      picking = true
    }
      .nessieSelectSheet(label, isPresented: $picking, options: options, selection: $picked, emptyTitle: none)
      .onChange(of: picking) { _, open in
        if !open, picked != Set(values) { choose(options.map(\.value).filter(picked.contains)) }
      }
  }
}

func planPeople(_ people: [ChatValue], reader: String) -> [NessieOption<String>] {
  people.filter { !$0["userId"].text.isEmpty }.map {
    NessieOption($0["userId"].text, planName($0["userId"].text, people, reader: reader), icon: .person)
  }
}

func planOptions(_ rows: [ChatValue], detail: String? = nil, icon: NessieIconName? = nil) -> [NessieOption<String>] {
  rows.map { row in
    let said = detail.map { row[$0].text } ?? ""
    return NessieOption(row.id, row["name"].text, detail: said.isEmpty ? nil : said, icon: icon)
  }
}

/// A number a person types, kept as they typed it.
struct PlanNumber: View {
  let label: String
  @Binding var text: String
  var help: String?

  var body: some View {
    NessieFormField(label, help: help) {
      NessieTextField(label, text: Binding(get: { text }, set: { typed in
        text = typed.filter { $0.isNumber || $0 == "," || $0 == "." }
      }))
        .keyboardType(.decimalPad)
    }
    .nessiePageMargin()
  }
}

/// A line of help under what it is about.
struct PlanNote: View {
  let text: String
  init(_ text: String) { self.text = text }

  var body: some View {
    Text(text).nessieText(.footnote, .inkMuted).fixedSize(horizontal: false, vertical: true).nessiePageMargin()
  }
}

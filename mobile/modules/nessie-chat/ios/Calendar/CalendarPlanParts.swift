import NessieUI
import SwiftUI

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

/// Which days: how many at once, then the ones shown between the way back and the way on, and today while it is
/// elsewhere.
struct PlanDates: View {
  let range: PlanRange
  let now: Date
  var views = PlanRange.views
  let change: ([String: String?]) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSegmentedControl(
        planText("view.label"), selection: Binding(get: { range.view }, set: { change(["view": $0]) }),
        options: views.map { NessieOption($0, planText("view." + $0)) })
      HStack(spacing: NessieSpace.s8) {
        NessieIconButton(.chevronLeft, label: planText("step.\(range.view).back")) { show(range.move(-1)) }
        NessieDateField(PlanClock.heading(range), selection: Binding(get: { range.shown }, set: { show($0) }))
        NessieIconButton(.chevronRight, label: planText("step.\(range.view).on")) { show(range.move(1)) }
      }
    }
    .nessiePageMargin()
    if !range.showsToday(now) {
      NessieChipStrip { NessieChip(planText("today")) { change(["day": nil]) } }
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
    let leg = entry.event?["leg"].text ?? ""
    // A journey is its shift's: which crew it is stands on the shift.
    let crew = leg.isEmpty ? entry.event?["crew"]["name"].text ?? "" : ""
    let parts = [
      PlanClock.on(entry, day), leg.isEmpty ? "" : planText("travel." + leg), entry.place,
      entry.event.map { planNames($0, people, reader: reader) } ?? "", crew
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
      accessory: accessory, subtitleLines: 3 + marks.count * 2, action: entry.opens ? { open(entry) } : nil)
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
    ) {
      planStopTyping()
      picking = true
    }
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
      planStopTyping()
      picking = true
    }
      .nessieSelectSheet(label, isPresented: $picking, options: options, selection: $picked, emptyTitle: none)
      .onChange(of: picking) { _, open in
        if !open, picked != Set(values) { choose(options.map(\.value).filter(picked.contains)) }
      }
  }
}

/// Ends typing before a sheet opens over the form: a field left being typed in brings the keyboard back over the
/// form when the sheet closes.
func planStopTyping() {
  UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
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

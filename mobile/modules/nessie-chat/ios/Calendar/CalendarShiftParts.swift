import NessieUI
import SwiftUI

/// What stands between this plan and the people on it: drafts nobody has been told about.
struct PublishDrafts: View {
  let drafts: [ChatValue]
  @ObservedObject var store: PlanStore

  var body: some View {
    if !drafts.isEmpty {
      NessieNotice(planCount("publish.waiting", drafts.count)) {
        NessieButton(
          planCount("publish.publish", drafts.count), variant: .primary, size: .compact,
          isLoading: store.busy == "publish", action: publish
        )
        .disabled(store.busy != nil)
      }
      .nessiePageMargin()
    }
    if let problem = store.problem { NessieErrorState(problem, layout: .inline) }
  }

  private func publish() {
    store.run("publish") {
      let answer = try await store.api.get(PlanAPI.schedule + "/publish", "POST", ["eventIds": drafts.map(\.id)])
      return planCount("publish.done", answer["published"].count) + ". "
        + planCount("publish.told", answer["told"].count)
    }
  }
}

/// What is worth a look before the plan is told to anybody, closed until it is asked for.
struct LookFirst<Checks: View>: View {
  let count: Int
  @ViewBuilder let checks: () -> Checks
  @State private var isOpen = false

  var body: some View {
    NessieSection {
      NessieDisclosure(planCount("check.count", count), isExpanded: $isOpen) { checks() }
    }
  }
}

/// The warnings of a plan, a row for each. A row names and opens the event `opens` says: the shift it is about, or
/// on that shift's own page the one it clashes with.
struct PlanChecks: View {
  let checks: [ChatValue]
  let events: [ChatValue]
  let people: [ChatValue]
  let bookables: [ChatValue]
  let reader: String
  var opens = "eventId"
  /// Nil in the editor, where nothing is to be left.
  var navigate: ((String) -> Void)?

  /// Which event it is: a journey of a shift by which way it goes, since both are named after the shift.
  private func about(_ event: ChatValue) -> String {
    let leg = event["leg"].text
    return [
      event["title"].text, leg.isEmpty ? "" : planText(leg == "back" ? "travel.back" : "travel.there"),
      PlanClock.whole(event)
    ].filter { !$0.isEmpty }.joined(separator: ", ")
  }

  var body: some View {
    ForEach(Array(checks.enumerated()), id: \.offset) { _, check in
      let event = events.first { !$0.id.isEmpty && $0.id == check[opens].text }
      NessieListRow(
        planCheckSentence(check, people: people, bookables: bookables, events: events, reader: reader),
        subtitle: event.map(about),
        leading: .icon(.warning, tone: .warning), accessory: navigate == nil || event == nil ? .none : .chevron,
        titleLines: 4, action: navigate.flatMap { navigate in
          event.map { event in { navigate(CalendarPlan.address(event: event.id)) } }
        })
    }
  }
}

/// Copy the week on screen onto weeks ahead, as drafts: told to nobody until published.
struct CopyWeek: ViewModifier {
  /// How many weeks ahead a week can be copied onto.
  private static let weeksAhead = 8

  let monday: Date
  @ObservedObject var store: PlanStore
  @Binding var isPresented: Bool
  /// Called with the first week it was copied onto.
  let copied: (Date) -> Void
  /// Weeks from the one on screen.
  @State private var chosen: Set<Int> = [1]

  private func week(_ ahead: Int) -> Date { ClientsCalendarClock.add(7 * ahead, to: monday) }

  func body(content: Content) -> some View {
    content.nessieSheet(
      planText("copy.title", ["week": PlanClock.week(monday)]), isPresented: $isPresented, size: .large,
      confirm: NessieSheetAction(
        planCount("copy.copy", chosen.count), disabled: chosen.isEmpty || store.busy != nil,
        isLoading: store.busy == "copy", action: copy)
    ) {
      if let problem = store.problem { NessieErrorState(problem, layout: .inline) }
      PlanNote(planText("copy.about"))
      NessieSection(planText("copy.onto")) {
        ForEach(1...Self.weeksAhead, id: \.self) { ahead in
          NessieChoiceRow(PlanClock.week(week(ahead)), kind: .multiple, isSelected: chosen.contains(ahead)) {
            chosen.formSymmetricDifference([ahead])
          }
        }
      }
    }
  }

  private func copy() {
    let onto = chosen.sorted().map(week)
    store.run("copy") {
      // One week after another: a week that could not be copied leaves the ones before it as they are.
      var count = 0
      for first in onto {
        let answer = try await store.api.get(PlanAPI.schedule + "/copy", "POST", [
          "from": monday.ISO8601Format(), "to": ClientsCalendarClock.add(7, to: monday).ISO8601Format(),
          "onto": first.ISO8601Format()
        ])
        count += answer["copied"].count
      }
      isPresented = false
      if let first = onto.first { copied(first) }
      return planCount("copy.done", count) + ". " + planText("copy.asDrafts")
    }
  }
}

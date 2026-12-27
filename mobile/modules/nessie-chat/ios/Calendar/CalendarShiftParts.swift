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

  var body: some View {
    ForEach(Array(checks.enumerated()), id: \.offset) { _, check in
      let event = events.first { !$0.id.isEmpty && $0.id == check[opens].text }
      NessieListRow(
        planCheckSentence(check, people: people, bookables: bookables, events: events, reader: reader),
        subtitle: event.map { planTitle($0) + ", " + PlanClock.whole($0) },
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
  @State private var selection = CalendarWeekCopy()

  private func week(_ ahead: Int) -> Date { ClientsCalendarClock.add(7 * ahead, to: monday) }

  func body(content: Content) -> some View {
    content.nessieSheet(
      planText("copy.title", ["week": PlanClock.week(monday)]),
      isPresented: Binding(
        get: { isPresented },
        set: { open in if store.busy != "copy" { isPresented = open } }
      ), size: .large,
      confirm: NessieSheetAction(
        planCount("copy.copy", selection.chosen.count), disabled: selection.chosen.isEmpty || store.busy != nil,
        isLoading: store.busy == "copy", action: copy)
    ) {
      if let failed = selection.unconfirmed {
        NessieErrorState(planText("copy.unconfirmed", ["week": PlanClock.week(week(failed))]), layout: .inline)
      }
      PlanNote(planText("copy.about"))
      NessieSection(planText("copy.onto")) {
        ForEach(1...Self.weeksAhead, id: \.self) { ahead in
          NessieChoiceRow(
            PlanClock.week(week(ahead)), kind: .multiple, isSelected: selection.chosen.contains(ahead),
            lockedReason: selection.completed[ahead].map { planCount("copy.done", $0) }
          ) { selection.toggle(ahead) }
          .disabled(store.busy != nil)
        }
      }
    }
    .onChange(of: isPresented) { _, open in
      if !open { selection = CalendarWeekCopy() }
    }
  }

  private func copy() {
    let onto = selection.chosen.sorted()
    guard let first = onto.first else { return }
    store.run("copy") {
      var count = 0
      for ahead in onto {
        do {
          let answer = try await store.api.get(PlanAPI.schedule + "/copy", "POST", [
            "from": monday.ISO8601Format(), "to": ClientsCalendarClock.add(7, to: monday).ISO8601Format(),
            "onto": week(ahead).ISO8601Format()
          ])
          let made = answer["copied"].count
          selection.finish(ahead, count: made)
          count += made
        } catch {
          selection.finish(ahead, count: nil)
          return nil
        }
      }
      isPresented = false
      copied(week(first))
      return planCount("copy.done", count) + ". " + planText("copy.asDrafts")
    }
  }
}

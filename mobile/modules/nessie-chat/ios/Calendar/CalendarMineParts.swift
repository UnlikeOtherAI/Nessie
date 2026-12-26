import NessieUI
import SwiftUI

/// The one thing that would make the reader's own days more complete, while there is one. Done in Set up.
struct OwnCalendarStep: View {
  let api: ChatAPI
  let person: ChatValue
  let navigate: (String) -> Void
  /// Whether a calendar could be connected at all: some teams have no provider set up.
  @State private var offered = false

  private var asks: ChatValue? {
    person["connections"].items.first { !["connected", "unavailable"].contains($0["state"].text) }
  }
  private var step: String? {
    if asks != nil { return "attention" }
    if person["calendar"].text == "not_connected" && offered { return "connect" }
    return person["workingHours"] == .null ? "hours" : nil
  }

  var body: some View {
    // A stack, not a group: it is there to read from while there is nothing to say yet.
    VStack(spacing: NessieSpace.s0) {
      if let step {
        NessieNotice(
          planText("ownStep." + step, ["account": asks?["account"].text ?? ""]),
          tone: step == "attention" ? .warning : .info
        ) {
          NessieButton(planText("ownStep.do." + step), size: .compact) { navigate("/calendar?tab=setup&part=own") }
        }
        .nessiePageMargin()
      }
    }
    .planTask(api) {
      let providers = try? await api.get("/api/v1/comms/providers")["providers"].items
      offered = (providers ?? []).contains {
        $0["available"].yes && ["google", "microsoft"].contains($0["provider"].text)
      }
    }
  }
}

/// Shifts somebody put the reader on, each answered here in one press.
struct AnswerShifts: View {
  let asks: [ChatValue]
  @ObservedObject var store: PlanStore
  let navigate: (String) -> Void

  var body: some View {
    if !asks.isEmpty {
      NessieSection(planText("plan.answer")) {
        ForEach(asks, id: \.id) { event in
          let place = CalendarPlan.place(event)
          NessieListRow(
            event["title"].text,
            subtitle: [PlanClock.whole(event), place].filter { !$0.isEmpty }.joined(separator: "\n"),
            leading: .icon(.briefcase, tone: .warning), accessory: .chevron, subtitleLines: 3
          ) { navigate(CalendarPlan.address(event: event.id)) }
          NessieButtonRow {
            NessieButton(
              planText("answer.accept"), variant: .primary, size: .compact,
              isLoading: store.busy == "answer:" + event.id
            ) { send(event, "accepted") }
            NessieButton(planText("answer.decline"), size: .compact) { send(event, "declined") }
          }
          .disabled(store.busy != nil)
          if store.tried == "answer:" + event.id, let problem = store.problem {
            NessieErrorState(problem, layout: .inline)
          }
        }
      }
    }
  }

  private func send(_ event: ChatValue, _ answer: String) {
    store.run("answer:" + event.id) {
      try await store.api.get(PlanAPI.event(event.id) + "/answer", "POST", ["answer": answer])
      return nil
    }
  }
}

/// The reader's open tickets with no time set aside. A ticket opens; its button finds the next free hour for it.
struct TicketsToPlan: View {
  private static let laterShown = 8
  let groups: [String: [ChatValue]]
  let nothingToAnswer: Bool
  @ObservedObject var store: PlanStore
  let navigate: (String) -> Void
  let plan: (ChatValue) -> Void
  @State private var all = false

  var body: some View {
    if groups.isEmpty {
      if nothingToAnswer {
        NessieSection(planText("plan.title")) {
          PlanNote(planText("plan.nothing")).padding(.vertical, NessieSpace.s12)
        }
      }
    } else {
      ForEach(["late", "due", "later"].filter { groups[$0] != nil }, id: \.self) { group in
        let tickets = groups[group] ?? []
        let shown = group == "later" && !all ? Array(tickets.prefix(Self.laterShown)) : tickets
        NessieSection(planText("plan.title") + " · " + planText("plan." + group)) {
          ForEach(shown, id: \.id) { row($0, late: group == "late") }
          if shown.count < tickets.count {
            NessieListRow(planCount("plan.all", tickets.count)) { all = true }
          }
        }
      }
    }
  }

  @ViewBuilder private func row(_ ticket: ChatValue, late: Bool) -> some View {
    let address = CalendarPlan.address(ticket: ticket.id, project: ticket["projectId"].text)
    let due = CalendarPlan.dueDay(ticket["dueDate"].text)
    NessieListRow(
      ticket["title"].text.isEmpty ? planText("untitled") : ticket["title"].text,
      subtitle: due.map { planText(late ? "plan.wasDue" : "plan.dueOn", ["day": PlanClock.day($0)]) },
      leading: .icon(.ticket, tone: late ? .warning : .neutral), accessory: address == nil ? .none : .chevron,
      action: address.map { address in { navigate(address) } })
    NessieButton(
      planText("plan.plan"), icon: .calendarClock, size: .compact, isLoading: store.busy == "plan:" + ticket.id
    ) { plan(ticket) }
      .disabled(store.busy != nil)
      .nessiePageMargin()
    if store.tried == "plan:" + ticket.id, let problem = store.problem {
      NessieErrorState(problem, layout: .inline)
    }
  }
}

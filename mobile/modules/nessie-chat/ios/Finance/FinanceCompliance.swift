import NessieUI
import SwiftUI

struct ComplianceScope {
  let read: ComplianceRead
  let actions: ComplianceActions
  let current: () -> Bool
  let refresh: () -> Void
  var session: FinanceSession { read.session }
  var rows: [ChatValue] { read.entities.rows }
  var initial: String { read.entity.isEmpty ? rows.first?.id ?? "" : read.entity }

  @MainActor func send(_ path: String, _ input: [String: Any], _ status: String, method: String = "POST",
                       deadlineError: ((String) -> Void)? = nil) {
    actions.send(self, path: path, method: method, input: input, status: status, deadlineError: deadlineError)
  }
}

struct FinanceCompliance: View {
  let session: FinanceSession
  @StateObject private var actions = ComplianceActions()
  @State private var year = "2026"
  @State private var showing = false
  @Environment(\.financeLeave) private var leave
  private var tab: String { session.route.params["tab"] ?? "deadlines" }
  private var tabs: [String] { ["deadlines", "registers", "catalogue"] }

  var body: some View {
    let load = { try await ComplianceRead.read(session) }
    FinanceRead(session: session, failureKey: complianceFailure, load: load) { read, current, refresh in
      let scope = ComplianceScope(read: read, actions: actions, current: current, refresh: refresh)
      FinanceScreen(refresh: { if !actions.busy { refresh() } }, content: {
        if tab != "catalogue" { controls(scope) }
        if actions.busy { NessieSpinner(financeCopy("cash.loading")) }
        if !actions.notice.isEmpty { NessieNotice(actions.notice).nessiePageMargin() }
        if !actions.problem.isEmpty { NessieNotice(actions.problem, tone: .warning).nessiePageMargin() }
        if tab != "catalogue", read.failure == nil { summary(read.dashboard["summary"]) }
        NessieTabStrip(selection: Binding(get: { tab }, set: { open($0, read.entity, current) }),
                       tabs: tabs.map { NessieTab($0, complianceCopy("tabs." + $0)) })
        if tab == "catalogue" {
          ComplianceCatalogue(session: session, current: current)
        } else if let error = read.failure {
          NessieErrorState(financeCopy(error), retry: refresh)
        } else if tab == "registers" {
          ComplianceRegisters(scope: scope)
        } else {
          ComplianceDeadlines(scope: scope)
        }
      }).disabled(actions.busy)
    }
  }

  private func open(_ tab: String, _ entity: String, _ current: () -> Bool) {
    guard current(), !actions.busy else { return }
    let move = { session.open(financePath("/finance/live/compliance", ["tab": tab, "entityId": entity])) }
    if let leave { leave.go(move) } else { move() }
  }

  private func controls(_ scope: ComplianceScope) -> some View {
    let entity = scope.read.entity
    let choice = Binding(get: { entity }, set: { open(tab, $0, scope.current) })
    let options = scope.rows.map { NessieOption($0.id, $0.label + " · " + $0["countryCode"].text) }
    let all = complianceCopy("allEntities")
    return NessieSection {
      let name = scope.rows.first { $0.id == entity }.map { $0.label + " · " + $0["countryCode"].text }
      let label = financeCopy("financeHelp.terms.filters") + " · " + complianceCopy("actions.entityCalendar")
      let detail = scope.read.entities.invalid ? complianceCopy("errors.invalid") : name ?? all
      NessieDisclosure(label, detail: detail, isExpanded: $showing) {
        NessieFormField(complianceCopy("fields.entityFilter")) {
          NessieSelect(all, selection: choice, options: [NessieOption("", all)] + options)
        }
        FinanceLeaveRow(label: financeCopy("entities.actions.manage")) {
          if scope.current() {
            session.open(financePath("/admin/finance", ["section": "entities", "entityId": entity]))
          }
        }
        let yearLabel = complianceCopy("fields.taxYear")
        NessieFormField(yearLabel) {
          NessieSelect(yearLabel, selection: $year, options: ["2025", "2026", "2027"].map { NessieOption($0, $0) })
        }
        if entity.isEmpty { NessieNotice(complianceCopy("actions.seedSelectEntityHint")) }
        NessieButton(complianceCopy("actions.seedYear", ["year": year])) {
          guard !entity.isEmpty, let taxYear = Int(year) else { return }
          scope.send("entities/" + entity + "/obligations/seed", ["taxYear": taxYear], "seeded")
        }.disabled(entity.isEmpty || scope.read.failure != nil)
      }
    }
  }

  @ViewBuilder private func summary(_ value: ChatValue) -> some View {
    let keys = ["overdue", "dueSoon", "changes", "monitors"]
    let fields = ["overdueCount", "dueWithin30DaysCount", "unacknowledgedChangesCount", "activeMonitorsCount"]
    let totals = fields.map { value[$0].count }
    let visible = totals.indices.filter { totals[$0] > 0 }
    if !visible.isEmpty {
      NessieSection {
        ForEach(visible, id: \.self) { index in
          NessieValueRow(complianceCopy("kpis." + keys[index]), value: String(totals[index]))
        }
      }
    }
  }
}

struct ComplianceField: View {
  let name: String
  @Binding var values: [String: String]
  var required = false
  var choices: [String] = []
  var group = ""

  var body: some View {
    let label = complianceCopy("fields." + name)
    let value = Binding(get: { values[name] ?? "" }, set: { values[name] = $0 })
    NessieFormField(label, isRequired: required) {
      if choices.isEmpty {
        NessieTextField(label, text: value)
      } else {
        NessieSelect(label, selection: value, options: choices.map {
          NessieOption($0, complianceCopy(group + "." + $0))
        })
      }
    }
  }
}

struct ComplianceEntityPicker: View {
  let scope: ComplianceScope
  @Binding var entity: String

  var body: some View {
    let label = complianceCopy("fields.entity")
    NessieFormField(label, isRequired: true) {
      NessieSelect(label, selection: $entity, options: scope.rows.map {
        NessieOption($0.id, $0.label + " · " + $0["countryCode"].text)
      })
    }
  }
}

import NessieUI
import SwiftUI

extension PayrollScope {
  func worker(_ id: String) -> String { runPath + "/people/" + id }
  func money(_ amount: String) -> String { financeAmount(run, amount: amount) }
  func person(_ field: String, _ id: String) -> ChatValue {
    run[field].items.first { $0["employeeId"].text == id } ?? .null
  }

  func state(_ id: String) -> String {
    if run["staleTermEmployeeIds"].items.contains(.string(id)) { return "staleRunTerms" }
    let entry = person("entries", id)
    if entry != .null { return entry["source"]["kind"].text == "calculated" ? "calculated" : "entered" }
    if correction { return "noAdjustment" }
    if person("excludedPeople", id) != .null { return "excluded" }
    let overlap = run["overlappingPay"].items.filter { $0["employeeId"].text == id }
    if overlap.contains(where: { $0["reserved"].yes }) { return "payLater" }
    return overlap.isEmpty ? "needsDetails" : "overlapAmounts"
  }
}

struct PayrollOriginal<Content: View>: View {
  let scope: PayrollScope
  let needed: Bool
  @ViewBuilder let content: (ChatValue) -> Content

  var body: some View {
    if scope.correction && needed {
      FinanceRead(session: scope.session, load: load) { data, _, _ in content(data) }
    } else { content(.null) }
  }

  private func load() async throws -> ChatValue {
    try await payrollRun(scope.session, scope.run["correctsPeriodId"].text)
  }
}

struct PayrollParticipants: View {
  let scope: PayrollScope
  private var run: ChatValue { scope.run }

  var body: some View {
    PayrollOriginal(scope: scope, needed: scope.draft) { original in
      let entries = run["entries"].items
      let excluded = run["excludedPeople"].items
      let known = entries + run["outstandingPeople"].items + excluded
      let ids = Set(known.map { $0["employeeId"] })
      let extra = original["entries"].items.filter { !ids.contains($0["employeeId"]) }
      let people = known + extra
      NessieSection(payrollCopy("peopleInRun")) {
        if people.isEmpty { NessieEmptyState(payrollCopy("noEntries")) }
        if !excluded.isEmpty {
          NessieValueRow(payCount("runPeopleCount", people.count), value: payCount("leftOutCount", excluded.count))
        }
      }
      ForEach(people, id: \.self) { row in
        let id = row["employeeId"].text
        let state = scope.state(id)
        let entry = scope.person("entries", id)
        NessieSection {
          NessieListRow(payName(row), subtitle: payrollCopy(state), accessory: .chevron) {
            scope.open(scope.worker(id))
          }
          if entry != .null {
            NessieValueRow(payrollCopy("gross"), value: scope.money(entry["gross"].text))
            NessieValueRow(payrollCopy("net"), value: scope.money(entry["net"].text))
          }
          if state != "staleRunTerms" { PayrollParticipation(scope: scope, person: row) }
        }
      }
    }
  }
}

struct PayrollParticipation: View {
  let scope: PayrollScope
  let person: ChatValue
  var reviewed: ChatValue = .null
  @State private var version: Int?
  @State private var reason = ""
  @State private var category = ""
  private var id: String { person["employeeId"].text }
  private var excluding: Bool { reviewed != .null || scope.person("excludedPeople", id) == .null }
  private var title: String {
    payrollCopy(reviewed != .null ? "coveredBySlips" : excluding ? "excludePerson" : "includePerson")
  }

  var body: some View {
    if scope.draft && !scope.correction && scope.book.allows("participation") && person != .null {
      if let version {
        if version != scope.runVersion {
          NessieNotice(payrollCopy("changed"))
        } else {
          if excluding { exclusion }
          payField("decisionNote", $reason).financeUnsaved(!reason.isEmpty || !category.isEmpty)
          NessieButton(title, variant: .primary) { save(version) }
            .disabled(!validSetupText(reason, limit: 250) || (excluding && reviewed == .null && category.isEmpty))
        }
        NessieButton(payrollCopy("cancel")) { self.version = nil }
      } else {
        NessieButton(title) {
          version = scope.runVersion
          category = ""
          reason = ""
        }
      }
    }
  }

  @ViewBuilder private var exclusion: some View {
    if scope.person("entries", id) != .null { NessieNotice(payrollCopy("removeAmounts")) }
    if reviewed != .null {
      ReviewedPayslips(scope: scope, review: reviewed)
    } else {
      let choices = ["", "notOwed", "later"]
      let labels = ["choose", "notOwed", "payLater"]
      paySelect("reason", $category, choices.indices.map { NessieOption(choices[$0], payrollCopy(labels[$0])) })
    }
  }

  private func save(_ expected: Int) {
    guard scope.runVersion == expected else { return }
    var command = scope.target("participation")
    command["employeeId"] = id
    command["termId"] = person["termId"].text
    command["excluded"] = excluding
    command["reason"] = reason.trimmingCharacters(in: .whitespaces)
    if excluding { command["category"] = reviewed == .null ? category : "notOwed" }
    if reviewed != .null { command["reviewedPay"] = reviewed.documentJSON }
    scope.save(command) { _ in version = nil }
  }
}

struct ReviewedPayslips: View {
  let scope: PayrollScope
  let review: ChatValue

  var body: some View {
    let ids = review["entryIds"].items
    ForEach(ids.indices, id: \.self) { index in
      NessieListRow(payrollCopy("reviewedSlip", ["number": String(index + 1)]), accessory: .chevron) {
        scope.open(staffRoot + "/payslips/" + ids[index].text)
      }
    }
  }
}

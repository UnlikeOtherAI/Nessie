import NessieUI
import SwiftUI

struct PayrollTimeDoorway: View {
  let scope: PayrollScope
  var person: String?
  var period: String?

  private var path: String {
    financePath("payroll/time", ["period": period ?? "", "person": person ?? ""])
  }

  var body: some View {
    FinanceRead(session: scope.session, load: load) { available, valid, _ in
      if available {
        NessieSection {
          NessieListRow(timeCopy(person == nil ? "title" : "contractTime"), accessory: .chevron) {
            if valid() { scope.open("/finance/live/" + path) }
          }
        }
      }
    }
  }

  private func load() async throws -> Bool {
    guard let value = try? await scope.session.scoped(path), value["own"] == .flag(false),
      period == nil || value["period"].id == period else { return false }
    return value["people"].items.contains { person == nil || $0.id == person }
  }
}

struct PayrollInbox: View {
  let scope: PayrollScope
  let person: String?
  @State private var page = 1

  var body: some View {
    if scope.book.allows("terms") {
      FinanceRead(session: scope.session, failureKey: failure, load: load) { inbox, valid, reload in
        let rows = inbox["requests"].items
        if inbox != .null && (!rows.isEmpty || page > 1) {
          NessieSection(payrollCopy("details.requests")) {
            if person != nil && rows.contains(where: { $0["decision"] == .null }) {
              NessieNotice(payrollCopy("details.reviewHelp"))
            }
          }
          ForEach(rows, id: \.id) { row in
            if person == nil {
              NessieSection {
                NessieListRow(payName(row), accessory: .chevron) {
                  if valid() { scope.open(peopleRoot + "/" + row["employeeId"].text + "?tab=contract") }
                }
              }
            }
            FinanceChangeRequest(request: row)
            if person != nil && row["decision"] == .null {
              PayrollDecision(scope: scope, row: row, valid: valid, reload: reload)
            }
          }
          if page > 1 || inbox["more"].yes {
            NessiePager(page: page, hasNext: inbox["more"].yes, onPrevious: {
              if valid() && page > 1 { page -= 1 }
            }, onNext: { if valid() && inbox["more"].yes { page += 1 } })
          }
        }
      }.id(page)
    }
  }

  private func failure(_ error: Error) -> String { "financePayroll.unavailable" }

  private func load() async throws -> ChatValue {
    let path = financePath("payroll/detail-requests", ["employeeId": person ?? "", "page": String(page)])
    do {
      let data = try await scope.session.scoped(path)
      guard case .array(let rows) = data["requests"], rows.count <= 25, case .flag = data["more"],
        rows.allSatisfy({ row in
          UUID(uuidString: row.id) != nil && UUID(uuidString: row["employeeId"].text) != nil
            && (person == nil || row["employeeId"].text == person)
            && ["tax", "name", "other"].contains(row["category"].text)
            && ["", "resolved", "declined", "withdrawn"].contains(row["decision"].text)
        }) else { throw URLError(.badServerResponse) }
      return data
    } catch let error as ChatFailure where error.status == 403 { return .null }
  }
}

private struct PayrollDecision: View {
  let scope: PayrollScope
  let row: ChatValue
  let valid: () -> Bool
  let reload: () -> Void
  @State private var declining = false
  @State private var reason = ""
  @State private var busy = false
  @State private var failure = ""

  var body: some View {
    NessieSection {
      let tax = row["category"].text == "tax"
      NessieButton(payrollCopy(tax ? "details.reviewTax" : "details.reviewTerms")) {
        let mode = row["category"].text == "other" ? "&change=terms" : ""
        let tab = tax ? "tax" : "contract"
        if valid() { scope.open(peopleRoot + "/" + row["employeeId"].text + "?tab=" + tab + mode) }
      }
      NessieButton(payrollCopy("details.resolve")) { decide(false) }
      if declining {
        NessieFormField(payrollCopy("details.reason"), isRequired: true) {
          NessieTextArea(payrollCopy("details.reason"), text: $reason)
        }.financeUnsaved(!reason.isEmpty)
        NessieButton(payrollCopy("details.decline"), variant: .primary) { decide(true) }
          .disabled(!validSetupText(reason, limit: 500))
        NessieButton(payrollCopy("cancel")) { declining = false }
      } else { NessieButton(payrollCopy("details.decline")) { declining = true } }
      if !failure.isEmpty { NessieNotice(payrollCopy(failure)) }
    }.disabled(busy)
  }

  private func decide(_ decline: Bool) {
    guard !busy, valid(), scope.current(), scope.book.allows("terms") else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        let path = "/api/v1/finance/payroll/detail-requests/" + row["employeeId"].text + "/" + row.id
        var command = ["decision": decline ? "declined" : "resolved"]
        if decline { command["reason"] = reason.trimmingCharacters(in: .whitespacesAndNewlines) }
        _ = try await scope.session.api.get(path, "POST", command)
        if valid() && scope.current() { reload() }
      } catch {
        failure = payrollFailure(error)
        if valid() && ["changed", "notFound", "denied"].contains(failure) { reload() }
      }
    }
  }
}

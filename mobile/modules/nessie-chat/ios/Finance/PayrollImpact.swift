import NessieUI
import SwiftUI

let runsRoot = staffRoot + "/runs"

func payPeriod(_ period: ChatValue) -> String {
  financeDate(period["startOn"].text) + " – " + financeDate(period["endOn"].text)
}

func validPayPeriod(_ row: ChatValue) -> Bool {
  UUID(uuidString: row.id) != nil && ["draft", "approved", "finalized"].contains(row["status"].text)
    && row["version"].count >= 1 && ["startOn", "endOn"].allSatisfy {
      DateFormatter.financeDay.date(from: row[$0].text) != nil
    }
}

struct PayrollImpact<Content: View>: View {
  let scope: PayrollScope
  let person: String
  let term: ChatValue
  let date: String
  @ViewBuilder let content: (@escaping () -> Bool) -> Content
  private var correction: Bool { term != .null }
  private var prepare: Bool {
    date.isEmpty && !term["superseded"].yes && scope.book.allows("prepareTermCorrection")
  }

  var body: some View {
    FinanceRead(session: scope.session, failureKey: failure, load: load) { rows, valid, reload in
      let locked = rows.contains { $0["status"].text != "draft" }
      let awaiting = rows.contains { $0["status"].text == "approved" }
      let eligible = rows.filter { $0["status"].text == "finalized" && $0["correctionId"] == .null }
      if correction || !rows.isEmpty {
        NessieSection {
          if correction {
            NessieNotice(payrollCopy(rows.isEmpty ? "noLockedTermsRuns" : "termsLockedRuns"))
            if awaiting && !date.isEmpty { NessieNotice(payrollCopy("termsAwaitFinish")) }
          } else {
            NessieNotice(payrollCopy(locked ? "termsDatedLocked" : "termsDatedDrafts"))
          }
          if prepare && eligible.count > 1 {
            NessieButton(payrollCopy("prepareAllTermCorrections")) {
              scope.saveAll(eligible.map(command), checking: valid) { _ in reload() }
            }
          }
        }
        ForEach(rows, id: \.id) { row in
          NessieSection {
            NessieValueRow(payPeriod(row), value: payrollCopy(row["status"].text))
            if correction { scope.link("reviewTermsRun", runsRoot + "/" + row.id) }
            if date.isEmpty && row["correctionId"] != .null {
              scope.link("openTermCorrection", runsRoot + "/" + row["correctionId"].text)
            } else if prepare && eligible.contains(row) {
              NessieButton(payrollCopy("prepareTermCorrection")) {
                scope.save(command(row), checking: valid) { id in
                  reload()
                  scope.open(runsRoot + "/" + id)
                }
              }
            }
          }
        }
      }
      if !date.isEmpty && !(correction ? awaiting : locked) { content(valid) }
    }
  }

  private func command(_ period: ChatValue) -> [String: Any] {
    ["action": "prepareTermCorrection", "employeeId": person, "termId": term.id,
     "periodId": period.id, "version": period["version"].count]
  }

  private func failure(_ error: Error) -> String { "financePayroll.unavailable" }

  private func load() async throws -> [ChatValue] {
    let base = "/api/v1/finance/payroll/people/" + person + "/terms/"
    let path = base + (correction ? term.id + "/" : "") + "impact"
    let data = try await scope.session.api.get(date.isEmpty ? path : financePath(path, ["effectiveOn": date]))
    guard data["employeeId"].text == person,
      correction ? data["termId"].text == term.id : data["effectiveOn"].text == date,
      case .array(let rows) = data["periods"], Set(rows.map(\.id)).count == rows.count,
      rows.allSatisfy({ row in
        validPayPeriod(row) && (row["correctionId"] == .null || UUID(uuidString: row["correctionId"].text) != nil)
      }) else { throw URLError(.cannotParseResponse) }
    return rows
  }
}

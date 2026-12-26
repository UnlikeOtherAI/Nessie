import NessieUI
import SwiftUI

func payrollRun(_ session: FinanceSession, _ id: String) async throws -> ChatValue {
  guard UUID(uuidString: id) != nil else { throw URLError(.badURL) }
  let run = try await session.api.get(session.booked("/api/v1/finance/payroll/periods/" + id))
  let arrays = ["entries", "outstandingPeople", "excludedPeople", "participationHistory", "differences"]
  guard run.id == id, validPayPeriod(run), !run["currency"].text.isEmpty,
    arrays.allSatisfy({ if case .array = run[$0] { return true }; return false }),
    case .array = run["payments"]["batches"], case .flag = run["canApprove"],
    case .flag = run["needsOtherApprover"] else { throw URLError(.cannotParseResponse) }
  let people = arrays.prefix(3).flatMap { run[$0].items }
  let ids = people.map { $0["employeeId"].text }
  guard PayrollAmount.totals(run["entries"].items) != nil,
    Set(ids).count == people.count, ids.allSatisfy({ UUID(uuidString: $0) != nil }),
    people.allSatisfy({ UUID(uuidString: $0["termId"].text) != nil }),
    run["entries"].items.allSatisfy({ UUID(uuidString: $0.id) != nil && !$0["lines"].items.isEmpty })
  else { throw URLError(.cannotParseResponse) }
  return run
}

func payrollDetail(_ session: FinanceSession) async throws -> ChatValue {
  guard let id = session.route.recordID else { return .null }
  if session.route.path.hasPrefix(runsRoot + "/") { return try await payrollRun(session, id) }
  guard session.route.path.hasPrefix(staffRoot + "/payslips/") else { return .null }
  do {
    let slip = try await session.api.get(session.booked("/api/v1/finance/payroll/payslips/" + id))
    guard slip["entry"].id == id, validPayPeriod(slip["period"]), case .array = slip["view"]["lines"],
      slip["view"]["currency"].text == slip["period"]["currency"].text
    else { throw URLError(.cannotParseResponse) }
    return slip
  } catch let error as ChatFailure {
    if error.code == "FINANCE_PAYROLL_OWN_PAYSLIP" { return .string("ownSlipHelp") }
    if error.code == "FINANCE_PAYROLL_RECIPIENT_CHANGED" { return .string("recipientChanged") }
    throw error
  }
}

struct PayrollDestination: View {
  let scope: PayrollScope
  private var route: FinanceRoute { scope.session.route }

  var body: some View {
    if route.path.hasSuffix("/import") {
      PayrollImport(scope: scope)
    } else if route.path.hasPrefix(peopleRoot) {
      PayrollPeople(scope: scope)
    } else if route.path.hasPrefix(staffRoot + "/payslips/"), let id = route.recordID {
      slip(id)
    } else if route.path == runsRoot + "/new" {
      PayrollStart(scope: scope)
    } else if route.recordID != nil {
      if route.path.contains("/people/"), let worker = route.path.split(separator: "/").last {
        PayrollWorker(scope: scope, person: worker.lowercased())
      } else { PayrollReview(scope: scope) }
    } else { PayrollRuns(scope: scope) }
  }

  @ViewBuilder private func slip(_ id: String) -> some View {
    let detail = scope.book.detail
    if detail.text.isEmpty {
      let export = [scope.book.access, scope.home].allSatisfy { $0["actions"].items.contains(.string("export")) }
      let path = "payroll/payslips/" + id + "/download"
      NessieSection { scope.link("period", runsRoot + "/" + detail["period"].id) }
      FinancePayslipDocument(session: scope.session, slip: detail["view"], download: export ? path : nil,
                             current: scope.current)
    } else {
      NessieSection {
        NessieNotice(payrollCopy(detail.text))
        if detail.text == "ownSlipHelp" { scope.link("ownSlipOpen", "/finance/live/me/payslips/" + id) }
      }
    }
  }
}

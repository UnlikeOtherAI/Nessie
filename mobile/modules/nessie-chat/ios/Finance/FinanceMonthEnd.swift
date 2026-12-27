import NessieUI
import SwiftUI

func reportCopy(_ key: String) -> String { financeCopy("cashReports." + key) }

/// The last five years of months, newest first, and the month in the address when it is none of them.
private func monthChoices(_ selected: String) -> [NessieOption<String>] {
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = .gmt
  let name = DateFormatter()
  name.locale = chatLocale()
  name.calendar = calendar
  name.timeZone = .gmt
  name.setLocalizedDateFormatFromTemplate("LLLLyyyy")
  let value = DateFormatter()
  value.locale = Locale(identifier: "en_US_POSIX")
  value.calendar = calendar
  value.timeZone = .gmt
  value.dateFormat = "yyyy-MM"
  var months = (0..<60).compactMap { calendar.date(byAdding: .month, value: -$0, to: Date()) }
    .map { NessieOption(value.string(from: $0), name.string(from: $0)) }
  if !months.contains(where: { $0.value == selected }), let date = value.date(from: selected) {
    months.append(NessieOption(selected, name.string(from: date)))
  }
  return months
}

private struct MonthAccess {
  let month: String
  let payroll: Bool
  let cash: Bool
}

struct FinanceMonthEnd: View {
  let session: FinanceSession
  @State private var month: String?

  var body: some View {
    FinanceRead(session: session, load: access) { access, current, refresh in
      FinanceScreen(refresh: { refresh() }, content: {
        let selected = month ?? access.month
        NessieFormField(reportCopy("packageMonth"), isRequired: true) {
          NessieSelect(reportCopy("packageMonth"), selection: Binding(get: { selected }, set: { month = $0 }),
                       options: monthChoices(selected))
        }.nessiePageMargin()
        if let period = FinanceMonth(selected) {
          if access.cash {
            MonthReview(session: session, period: period, payroll: access.payroll, allowed: current).id(selected)
          } else if access.payroll {
            NessieNotice(reportCopy("payrollIncluded")).nessiePageMargin()
          }
          if access.payroll {
            FinanceDownload(session: session, title: reportCopy("payrollPapers"), name: "payroll-" + selected + ".zip",
                            path: "payroll/months/" + selected + "/working-papers", current: current).id(selected)
          }
        }
      })
    }
  }

  private func access() async throws -> MonthAccess {
    async let payrollRead: Bool = {
      do {
        return try await session.scoped("payroll/access")["canExportPapers"].yes
      } catch let error as ChatFailure where error.status == 403 {
        return false
      }
    }()
    async let cashRead: Result<String, Error> = {
      do {
        return .success(try await session.scoped("cash/reports/overview")["through"].text)
      } catch {
        return .failure(error)
      }
    }()
    let payroll = try await payrollRead
    let today: String
    let cash: Bool
    switch await cashRead {
    case .success(let value):
      today = value
      cash = true
    case .failure(let error):
      if let failure = error as? ChatFailure, failure.status == 403, payroll {
        today = Date().ISO8601Format()
        cash = false
      } else {
        throw error
      }
    }
    guard let period = FinanceMonth(String(today.prefix(7))) else { throw URLError(.badServerResponse) }
    return MonthAccess(month: session.route.params["month"] ?? period.previous, payroll: payroll, cash: cash)
  }
}

private struct MonthReview: View {
  let session: FinanceSession
  let period: FinanceMonth
  let payroll: Bool
  let allowed: () -> Bool
  @State private var includePay = false
  @State private var model = "internal"

  var body: some View {
    FinanceRead(session: session, load: checklist) { data, valid, _ in
      let current = { allowed() && valid() }
      NessieSection {
        row("receiptsPending", data["receipts"], "cash/receipts", current)
        row("bankUnmatched", data["unmatched"], "cash/reconciliation?tab=unmatched", current)
      }
      if data["receipts"] == .null { NessieNotice(reportCopy("noCashBook")).nessiePageMargin() }
      if data["canDownload"].yes {
        FinanceTicketEvidence(session: session, month: period.value, current: current)
        if payroll {
          NessieSection { NessieSwitchRow(reportCopy("includePayroll"), isOn: $includePay) }
        }
        package(current: current)
      } else if payroll {
        NessieNotice(reportCopy("payrollIncluded")).nessiePageMargin()
      }
    }
    FinanceRead(session: session, load: coverage) { result, valid, _ in
      let current = { allowed() && valid() }
      let root = "general-ledger/"
      if result == .null {
        NessieNotice(reportCopy("noLedger")).nessiePageMargin()
        NessieSection {
          NessieListRow(financeCopy("ledger.title"), accessory: .chevron) {
            if current() { session.open("/finance/live/general-ledger") }
          }
        }
      } else {
        NessieSection {
          let url = financePath(root + "sources", ["from": result["from"].text, "until": period.until])
          row("unpostedThrough", result["pending"], url, current)
          NessieListRow(financeCopy("ledger.close"), accessory: .chevron) {
            if current() { session.open("/finance/live/general-ledger/close") }
          }
        }
      }
    }
    CashRecoveryLink(session: session, current: allowed)
  }

  private func row(_ label: String, _ value: ChatValue, _ path: String, _ current: @escaping () -> Bool) -> some View {
    NessieListRow(reportCopy(label), subtitle: value == .null ? reportCopy("checkUnavailable") : String(value.count),
                  accessory: .chevron) {
      if current() { session.open("/finance/live/" + path) }
    }
  }

  @ViewBuilder private func package(current: @escaping () -> Bool) -> some View {
    let included = includePay && payroll
    let query = included ? "?payroll=include" : ""
    let prefix = model == "internal" ? "accountant-internal" : model
    if period.models.count > 1 {
      NessieFormField(reportCopy("packageCountry")) {
        NessieSelect(cashCopy("choose"), selection: $model, options: period.models.map { key in
          let region = key.suffix(2).uppercased()
          let name = chatLocale().localizedString(forRegionCode: region) ?? region
          return NessieOption(key, key == "internal" ? reportCopy("internalPackage") : name)
        })
      }.nessiePageMargin()
    } else { NessieNotice(reportCopy("noCountryPackage")).nessiePageMargin() }
    NessieNotice(reportCopy(included ? "payrollIncluded" : "payrollSeparate")).nessiePageMargin()
    NessieNotice(reportCopy("accountantCoverage")).nessiePageMargin()
    let path = "cash/reports/accountant-packages/" + model + "/" + period.value + query
    FinanceDownload(session: session, title: reportCopy("monthlyPackage"),
                    name: prefix + "-" + period.value + "-v1.zip", path: path, current: current).id(path)
  }

  private func checklist() async throws -> ChatValue {
    let data = try await session.scoped("cash/reports/month-end/" + period.value)
    guard data["month"].text == period.value, case .flag = data["canDownload"],
      ["receipts", "unmatched"].allSatisfy({ validCount(data[$0]) || data[$0] == .null })
    else { throw URLError(.badServerResponse) }
    return data
  }

  private func coverage() async throws -> ChatValue {
    do {
      let data = try await session.scoped("general-ledger/close-review?until=" + period.until)
      guard data["until"].text == period.until, validCount(data["pending"]),
        DateFormatter.financeDay.date(from: data["from"].text) != nil else { throw URLError(.badServerResponse) }
      return data
    } catch let error as ChatFailure where error.code == "FINANCE_GL_NOT_FOUND" { return .null }
  }

  private func validCount(_ value: ChatValue) -> Bool {
    (0...Int(Int32.max)).contains(value.count) && value == .number(Double(value.count))
  }
}

struct CashRecoveryLink: View {
  let session: FinanceSession
  let current: () -> Bool

  var body: some View {
    FinanceRead(session: session, load: recovery) { allowed, valid, _ in
      if let keys = allowed {
        NessieSection {
          NessieListRow(cashCopy("operationLookup"), accessory: .chevron) {
            if valid() && current() { session.open("/finance/live/cash/operations") }
          }
          ForEach(keys, id: \.self) { key in
            NessieListRow(cashCopy("operationKey"), subtitle: key, accessory: .chevron) {
              if valid() && current() { session.open("/finance/live/cash/operations?key=" + key) }
            }
          }
        }
      }
    }
  }

  private func recovery() async throws -> [String]? {
    guard try await session.scoped("cash/operations/capability")["available"].yes else { return nil }
    return await session.outstandingCash()
  }
}

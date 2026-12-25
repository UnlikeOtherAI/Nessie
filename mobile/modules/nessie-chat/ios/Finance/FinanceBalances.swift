import NessieUI
import SwiftUI

func financeSummaryCopy(_ key: String, _ values: [String: String] = [:]) -> String {
  financeCopy("financeNativeSummary." + key, values)
}

struct FinanceTeamRead: FinanceSummarySource {
  let session: FinanceSession
  private let expiry = ContinuousClock.now + .seconds(30)

  func selected(_ value: ChatValue) -> Bool {
    value["organizationId"].text == session.api.organizationID && value["teamId"].text == session.api.teamID
  }

  func check() throws {
    try Task.checkCancellation()
    guard session.active, ContinuousClock.now < expiry else { throw ClientsFinanceProblem.unavailable }
  }

  func read(_ path: String, _ body: [String: Any]?) async throws -> ChatValue {
    try check()
    let value = try await session.api.get(path, body == nil ? "GET" : "POST", body)
    try check()
    return value
  }
}

struct FinanceBalances: View {
  let value: ClientsFinanceSummary
  let team: Bool

  private var currencies: [String] {
    Set(value.balances.keys).union(value.net?.keys.map { $0 } ?? []).sorted()
  }

  private func money(_ amount: Decimal, _ currency: String) -> String {
    financeAmount(.object(["currency": .string(currency)]), amount: NSDecimalNumber(decimal: amount).stringValue)
  }

  private func utcDate(_ date: Date) -> String {
    let formatter = DateFormatter()
    formatter.locale = chatLocale()
    formatter.timeZone = TimeZone(secondsFromGMT: 0)
    formatter.dateStyle = .medium
    return formatter.string(from: date)
  }

  var body: some View {
    NessieSection(financeSummaryCopy("recordedTitle")) {
      NessieNotice(financeSummaryCopy(team ? "teamFilter" : "clientFilter"))
      NessieNotice(financeSummaryCopy("coverage"))
      if currencies.isEmpty { NessieNotice(financeSummaryCopy("empty")) }
      ForEach(currencies, id: \.self) { currency in
        let balance = value.balances[currency] ?? ClientsFinanceBalance()
        NessieValueRow(financeSummaryCopy("invoiceBalance"), value: money(balance.outstanding, currency))
        NessieValueRow(financeSummaryCopy("payments"), value: money(balance.payments, currency))
        NessieValueRow(financeSummaryCopy("creditsApplied"), value: money(balance.credits, currency))
        if let net = value.net {
          NessieValueRow(financeSummaryCopy("netPosition"), value: money(net[currency] ?? 0, currency))
        }
      }
      if !team { NessieNotice(financeSummaryCopy(value.net == nil ? "netUnavailable" : "netBasis")) }
      if let date = workDate(value.point["knownThrough"].text), let utc = TimeZone(secondsFromGMT: 0) {
        let stamp = Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale(), timeZone: utc)
        NessieNotice(financeSummaryCopy("asOf", ["date": stamp.format(date)]))
      }
    }
    if !team && value.schedule == nil {
      NessieNotice(financeSummaryCopy("disputesMissing"), tone: .warning).nessiePageMargin()
    }
    if let schedule = value.schedule {
      if schedule.isEmpty { NessieNotice(financeSummaryCopy("scheduleEmpty")).nessiePageMargin() }
      ForEach(schedule.indices, id: \.self) { index in scheduleGroup(schedule[index]) }
    } else { NessieNotice(financeSummaryCopy("scheduleUnavailable")).nessiePageMargin() }
  }

  private func scheduleGroup(_ row: ClientsFinanceScheduleGroup) -> some View {
    NessieSection(financeSummaryCopy("scheduleTitle") + " · " + row.currency) {
      NessieNotice(financeSummaryCopy("scheduleBasis"))
      ForEach(row.facts.indices, id: \.self) { index in
        NessieValueRow(financeSummaryCopy(row.facts[index].label), value: money(row.facts[index].amount, row.currency))
      }
      ForEach(row.buckets.indices, id: \.self) { index in
        let bucket = row.buckets[index]
        // A bucket ends where the next one starts, so its last day is the one before, as on the web.
        let last = bucket.end.addingTimeInterval(-86_400)
        let label = financeSummaryCopy("bucket", ["start": utcDate(bucket.start), "end": utcDate(last)])
        NessieValueRow(label, value: money(bucket.amount, row.currency))
      }
    }
  }
}

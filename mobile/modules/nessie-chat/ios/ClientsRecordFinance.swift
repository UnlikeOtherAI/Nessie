import SwiftUI

private func financeText(_ key: String) -> String {
  ClientsText(key, "ClientsRecordFinance")
}

struct ClientsRecordFinance: View {
  @ObservedObject var api: ChatAPI
  let provider: String
  let teamId: String
  let authorityId: String
  let role: String
  let objectId: String
  let recordId: String
  let navigate: (String) -> Void
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.nativeClientsPageVisible) private var pageVisible

  static func isAdmitted(api: ChatAPI, provider: String, teamId: String, authorityId: String,
    role: String, objectId: String, recordId: String) async -> Bool {
    let record = ClientsFinanceRecord(provider: provider, teamId: teamId, authorityId: authorityId,
      role: role, objectId: objectId, recordId: recordId)
    do {
      try await ClientsFinanceRead(api, record).pilot()
      return true
    } catch { return false }
  }

  var body: some View {
    let record = ClientsFinanceRecord(provider: provider, teamId: teamId, authorityId: authorityId,
      role: role, objectId: objectId, recordId: recordId)
    if scenePhase == .active && pageVisible && api.isActive {
      ClientsRecordFinancePage(api: api, record: record, navigate: navigate)
        .id(record).id(ObjectIdentifier(api)).id(api.credentialRevision)
        .privacySensitive()
    }
  }
}

private struct FinanceDestination: Identifiable {
  let key: String
  let path: String
  var id: String { key }
}

private struct ClientsRecordFinancePage: View {
  let api: ChatAPI
  let record: ClientsFinanceRecord
  let navigate: (String) -> Void
  @State private var client: ClientsFinanceClient?
  @State private var binding: ChatValue?
  @State private var destinations = [FinanceDestination]()
  @State private var summary: ClientsFinanceSummary?
  @State private var notice: String?
  @State private var retry = 0
  @State private var lease: ClientsFinanceRead?
  @State private var visible = false
  @Environment(\.locale) private var locale

  private func reset() {
    lease = nil
    client = nil
    destinations = []
    summary = nil
    notice = nil
  }

  @MainActor private func refresh() async {
    while !Task.isCancelled {
      reset()
      let read = ClientsFinanceRead(api, record)
      do {
        let resolved = try await read.client(previousBinding: binding)
        try read.check()
        binding = resolved.binding
        lease = read
        client = resolved
        destinations = [.init(key: "live.openFinance", path: resolved.financePath)]
        if let drafts = try? await read.read("/api/finance/drafts/capabilities"),
          read.selected(drafts), drafts["contractVersion"] == .number(1),
          ["create", "edit", "revoke"].allSatisfy({ if case .flag = drafts["actions"][$0] { return true }; return false }) {
          try read.check()
          destinations.append(.init(key: "drafts.clientDrafts", path: resolved.draftsPath))
        }

        let context = try await read.read("/api/finance/native/context")
        guard read.selected(context), context["contractVersion"] == .number(1),
          context["effects"].text == "unavailable", context["customerAvailability"].text == "not_asserted",
          case .array(let actions) = context["admittedActions"] else { throw ClientsFinanceProblem.changed }
        let canView = Set(actions.filter { $0["action"].text == "view" }.map { $0["resourceType"].text })
        for (kind, path) in [("finance_invoice", "invoices"), ("finance_credit", "credits"), ("finance_settlement", "settlements")]
          where canView.contains(kind) {
          destinations.append(.init(key: path, path: try resolved.inventoryPath(path)))
        }
        if actions.isEmpty { notice = "state.denied" }
        else if case .object(let envelope) = context, envelope["ledger"] == ChatValue.null { notice = "state.noLedger" }
        else if !canView.isSuperset(of: ["finance_invoice", "finance_credit", "finance_settlement"]) { notice = "state.denied" }
        else {
          guard UUID(uuidString: context["ledger"].id) != nil else { throw ClientsFinanceProblem.changed }
          let result = try await read.summary(resolved, context: context,
            canSchedule: canView.isSuperset(of: ["finance_forecast", "finance_issuer"]))
          try read.check()
          summary = result
        }
      } catch {
        guard !Task.isCancelled else { return }
        let problem = error as? ClientsFinanceProblem
        if problem == .changed || !api.isActive || ProcessInfo.processInfo.systemUptime >= read.expires {
          reset()
        }
        notice = problem?.key ?? "state.unavailable"
      }
      let delay = max(0, read.expires - 5 - ProcessInfo.processInfo.systemUptime)
      do { try await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000)) } catch { return }
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      if let client, let lease, (try? lease.check()) != nil {
        Text(verbatim: client.name.isEmpty ? financeText("live.unnamedClient") : client.name).font(.headline)
        ForEach(client.contacts.indices, id: \.self) { index in
          let field = client.contacts[index]
          VStack(alignment: .leading) {
            Text(verbatim: field.label).font(.caption).foregroundStyle(.secondary)
            Text(verbatim: field.value)
          }
        }
        ForEach(destinations) { link in
          Button {
            guard visible, (try? lease.check()) != nil else { return }
            navigate(link.path)
          } label: {
            HStack {
              Text(verbatim: financeText(link.key))
              Spacer()
              Image(systemName: "chevron.right").accessibilityHidden(true)
            }.frame(minHeight: 44).contentShape(Rectangle())
          }
        }
        if let summary { balances(summary) }
      }
      if let notice {
        Text(verbatim: financeText(notice))
        if notice == "live.states.source_changed" {
          Button(financeText("live.openClient")) {
            guard visible, api.isActive, api.teamID == record.teamId else { return }
            navigate("/comms/records/" + [record.provider, record.teamId, record.objectId, record.recordId]
              .map(ClientsFinanceRead.escaped).joined(separator: "/"))
          }
        }
        Button(financeText("retry")) { reset(); retry += 1 }
      } else if summary == nil {
        ProgressView(financeText("state.loading"))
      }
    }
    .onAppear { visible = true }
    .onDisappear { visible = false; reset() }
    .task(id: retry) { await refresh() }
    // A slow optional ledger read must never extend the life of an already visible name or link.
    .task(id: lease?.expires) {
      guard let expiry = lease?.expires else { return }
      let delay = max(0, expiry - ProcessInfo.processInfo.systemUptime)
      do { try await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000)) } catch { return }
      if lease?.expires == expiry { reset(); notice = "state.unavailable" }
    }
  }

  private func money(_ value: Decimal, _ currency: String) -> String {
    let format = NumberFormatter()
    format.locale = locale
    format.numberStyle = .decimal
    format.minimumFractionDigits = ClientsFinanceRead.scales[currency] ?? 2
    format.maximumFractionDigits = format.minimumFractionDigits
    return format.string(from: NSDecimalNumber(decimal: value)) ?? NSDecimalNumber(decimal: value).stringValue
  }

  private func utcDate(_ date: Date) -> String {
    let formatter = DateFormatter()
    formatter.locale = locale
    formatter.timeZone = TimeZone(secondsFromGMT: 0)
    formatter.dateStyle = .medium
    return formatter.string(from: date)
  }

  @ViewBuilder private func balances(_ value: ClientsFinanceSummary) -> some View {
    Text(verbatim: financeText("recordedTitle")).font(.headline)
    Text(verbatim: financeText("clientFilter"))
    Text(verbatim: financeText("coverage")).font(.footnote).foregroundStyle(.secondary)
    let currencies = Set(value.balances.keys).union(value.net?.keys.map { $0 } ?? []).sorted()
    if currencies.isEmpty { Text(verbatim: financeText("empty")) }
    ForEach(currencies, id: \.self) { currency in
      let balance = value.balances[currency] ?? ClientsFinanceBalance()
      Text(verbatim: currency).font(.headline)
      LabeledContent(financeText("invoiceBalance"), value: money(balance.outstanding, currency))
      LabeledContent(financeText("payments"), value: money(balance.payments, currency))
      LabeledContent(financeText("creditsApplied"), value: money(balance.credits, currency))
      if let net = value.net {
        LabeledContent(financeText("netPosition"), value: money(net[currency] ?? 0, currency))
      }
    }
    Text(verbatim: financeText(value.net == nil ? "netUnavailable" : "netBasis")).font(.footnote)
    if let date = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(value.point["knownThrough"].text) {
      let utc = TimeZone(secondsFromGMT: 0)!
      let stamp = Date.FormatStyle(date: .abbreviated, time: .shortened, locale: locale, timeZone: utc).format(date)
      Text(verbatim: financeText("asOf").replacingOccurrences(of: "{{date}}", with: stamp)).font(.footnote)
    }
    Text(verbatim: financeText("scheduleTitle")).font(.headline)
    if let schedule = value.schedule {
      if schedule.isEmpty { Text(verbatim: financeText("scheduleEmpty")) }
      ForEach(schedule.indices, id: \.self) { index in
        let row = schedule[index]
        Text(verbatim: row.currency).font(.headline)
        ForEach(row.facts.indices, id: \.self) { i in
          LabeledContent(financeText(row.facts[i].label), value: money(row.facts[i].amount, row.currency))
        }
        ForEach(row.buckets.indices, id: \.self) { i in
          let bucket = row.buckets[i]
          let label = financeText("bucket").replacingOccurrences(of: "{{start}}", with: utcDate(bucket.start))
            .replacingOccurrences(of: "{{end}}", with: utcDate(bucket.end))
          LabeledContent(label, value: money(bucket.amount, row.currency))
        }
      }
    } else { Text(verbatim: financeText("scheduleUnavailable")) }
  }
}

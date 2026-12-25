import SwiftUI

private func financeText(_ key: String) -> String {
  localizedText(key, table: "ClientsRecordFinance")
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

private struct FinanceHandoff {
  let path: String
  let lease: ClientsFinanceRead
  let client: ClientsFinanceClient
  let permissions: ClientsFinancePermissions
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
  @State private var permissions: ClientsFinancePermissions?
  @State private var handoff: FinanceHandoff?
  @State private var visible = false

  private func reset() {
    permissions = nil
    lease = nil
    client = nil
    destinations = []
    summary = nil
    notice = nil
  }

  @MainActor private func refresh() async {
    if let handoff {
      self.handoff = nil
      do {
        try await handoff.lease.revalidate(handoff.client, permissions: handoff.permissions)
        try handoff.lease.check()
        guard visible else { return }
        navigate(handoff.path)
      } catch {
        guard visible, !Task.isCancelled else { return }
        reset()
        notice = (error as? ClientsFinanceProblem)?.key ?? "state.unavailable"
      }
      return
    }

    while !Task.isCancelled {
      reset()
      let read = ClientsFinanceRead(api, record)
      do {
        let resolved = try await read.client(previousBinding: binding)
        binding = resolved.binding
        let rights = try await read.permissions()
        var links = [FinanceDestination(key: "live.openFinance", path: resolved.financePath)]
        if rights.drafts != nil { links.append(.init(key: "drafts.clientDrafts", path: resolved.draftsPath)) }
        for (kind, path) in [("finance_invoice", "invoices"), ("finance_credit", "credits"), ("finance_settlement", "settlements")]
          where rights.canView.contains(kind) {
          links.append(.init(key: path, path: try resolved.inventoryPath(path)))
        }

        var message: String?
        var result: ClientsFinanceSummary?
        if rights.actions.isEmpty { message = "state.denied" }
        else if rights.ledger == .null { message = "state.noLedger" }
        else if !rights.canView.isSuperset(of: ["finance_invoice", "finance_credit", "finance_settlement"]) {
          message = "state.denied"
        } else {
          do {
            result = try await read.summary(resolved, ledgerId: rights.ledger.id,
              canSchedule: rights.canView.isSuperset(of: ["finance_forecast", "finance_issuer"]))
          } catch ClientsFinanceProblem.tooMany { message = "state.tooMany" }
          catch ClientsFinanceProblem.unavailable { message = "state.unavailable" }
          catch is ChatFailure { message = "state.unavailable" }
        }
        try await read.revalidate(resolved, permissions: rights)
        try read.check()
        guard visible else { return }
        permissions = rights
        lease = read
        client = resolved
        destinations = links
        notice = message
        summary = result
      } catch {
        guard visible, !Task.isCancelled else { return }
        reset()
        notice = (error as? ClientsFinanceProblem)?.key ?? "state.unavailable"
        return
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
            guard visible, let permissions, self.lease?.expires == lease.expires,
              (try? lease.check()) != nil else { return }
            handoff = FinanceHandoff(path: link.path, lease: lease, client: client, permissions: permissions)
            reset()
            retry += 1
          } label: {
            HStack {
              Text(verbatim: financeText(link.key))
              Spacer()
              Image(systemName: "chevron.right").accessibilityHidden(true)
            }.frame(minHeight: 44).contentShape(Rectangle())
          }
        }
        if let summary { FinanceBalances(value: summary, team: false) }
      }
      if let notice {
        Text(verbatim: financeText(notice))
        Button(financeText("retry")) { reset(); retry += 1 }
        // A record Finance cannot match still leads to the team's Finance, as on the web.
        if client == nil { Button(financeCopy("financeNativeSummary.allFinance")) { navigate("/finance") } }
      } else if summary == nil {
        ProgressView(financeText("state.loading"))
      }
    }
    .onAppear { visible = true }
    .onDisappear { visible = false; handoff = nil; reset() }
    .task(id: retry) { await refresh() }
    // A slow optional ledger read must never extend the life of an already visible name or link.
    .task(id: lease?.expires) {
      guard let expiry = lease?.expires else { return }
      let delay = max(0, expiry - ProcessInfo.processInfo.systemUptime)
      do { try await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000)) } catch { return }
      if lease?.expires == expiry { reset(); notice = "state.unavailable" }
    }
  }
}

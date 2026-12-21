import NessieUI
import SwiftUI

struct CashLookup: View {
  let session: FinanceSession
  @State private var input = ""
  @State private var requested: String?
  @State private var version = 0
  @State private var outstanding: [String] = []

  var body: some View {
    FinanceRead(session: session, load: access) { available, current, refresh in
      NessieScreen(surface: .grouped, onRefresh: { await MainActor.run { refresh() } }, content: {
        if available {
          VStack(alignment: .leading, spacing: NessieSpace.s16) {
            NessieFormField(cashCopy("operationKey"), isRequired: true) {
              NessieTextField(cashCopy("operationKey"), text: Binding(get: { input }, set: {
                input = $0
                requested = nil
              })).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            let key = input.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if !key.isEmpty, UUID(uuidString: key) == nil { NessieNotice(cashCopy("operationInvalid")) }
            NessieButton(cashCopy("search"), variant: .primary, fullWidth: true) {
              if current() { requested = key; version += 1 }
            }.disabled(UUID(uuidString: key) == nil)
            if requested == nil {
              ForEach(outstanding, id: \.self) { key in
                NessieButton(cashCopy("operationKey") + " · " + key, fullWidth: true) {
                  if current() { input = key; requested = key }
                }
              }
            }
            if let requested {
              CashLookupResult(session: session, key: requested, allowed: current)
                .id(requested).id(version)
            }
          }
          .nessiePageMargin()
          .task(id: requested) {
            if requested == nil { outstanding = await session.outstandingCash() }
          }
        } else { NessieNotice(cashCopy("operationUnavailable")).nessiePageMargin() }
      })
    }.onAppear {
      input = session.route.recordID ?? ""
      requested = session.route.recordID
    }
  }

  private func access() async throws -> Bool {
    try await session.scoped("cash/operations/capability")["available"].yes
  }
}

private struct CashLookupResult: View {
  let session: FinanceSession
  let key: String
  let allowed: () -> Bool

  var body: some View {
    FinanceRead(session: session, load: load) { result, current, _ in
      if let date = workDate(result["committedAt"].text) {
        let stamp = date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale()))
        NessieNotice(financeCopy("cash.operationRecorded", ["date": stamp]), tone: .success)
        if let address = cashRecord(result["effect"]["target"]) {
          NessieButton(cashCopy("operationOpen"), fullWidth: true) {
            if current() && allowed() { session.open(address) }
          }
        }
      } else { NessieNotice(cashCopy("operationUnavailable")) }
    }
  }

  private func load() async throws -> ChatValue {
    guard allowed(), UUID(uuidString: key) != nil else { throw URLError(.badURL) }
    do {
      let result = try await session.scoped("cash/operations/" + key)
      guard result["key"].text == key, workDate(result["committedAt"].text) != nil,
        UUID(uuidString: result["effect"]["target"].id) != nil else { throw URLError(.badServerResponse) }
      if allowed() { await session.resolveCash(key) }
      return result
    } catch let failure as ChatFailure where failure.status == 404 { return .null }
  }
}

func cashRecord(_ target: ChatValue) -> String? {
  guard UUID(uuidString: target.id) != nil else { return nil }
  let root = "/finance/live/cash/"
  let kind = target["kind"].text
  let areas = ["account": "accounts", "entry": "transactions", "receipt": "receipts", "supplier": "suppliers",
               "bankLine": "reconciliation", "schedule": "schedules", "template": "templates"]
  if let area = areas[kind] { return root + area + "/" + target.id }
  switch kind {
  case "statement": return root + "reconciliation/" + target.id + "?tab=statements"
  case "settings": return "/admin/finance?section=reporting"
  case "bill":
    let supplier = target["supplierId"].text
    return UUID(uuidString: supplier) == nil ? nil : root + "suppliers/" + supplier + "?bill=" + target.id
  default: return nil
  }
}

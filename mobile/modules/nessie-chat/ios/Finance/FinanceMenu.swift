import NessieUI
import SwiftUI

/// What the server says this person may open, read from each source by itself.
struct FinanceMenuData {
  let entities: FinanceEntities
  let allowed: Set<String>
  let failed: Bool

  static func load(_ session: FinanceSession, superAdmin: Bool) async throws -> Self {
    async let books = FinanceHomeData.load(session, includeReports: false)
    async let payroll = HomeSource.read(session, "payroll/access")
    let source = try await HomeSource.read(enabled: true) {
      try await session.api.get("/api/v1/finance/clients/capabilities")
    }
    let caps = source.data
    let directory = caps["state"].text == "ready" && FinanceTeamRead(session: session).selected(caps["binding"])
      && caps["roles"].items.contains { $0["state"].text == "ready" }
    async let crm = HomeSource.read(enabled: !directory) {
      try await session.api.get("/api/v1/comms/crm-authorities")
    }
    let home = try await books
    var settings: String?
    if home.settings != .null { settings = "banks" } else if home.canSetIssuer {
      settings = "issuer"
    } else if home.ledger != .null { settings = "ledger" }
    let setup = try await HomeSource.read(session, "payroll/setup", enabled: settings == nil)
    if setup.data != .null { settings = "employers" }
    let access = try await HomeSource.read(enabled: settings == nil && !superAdmin) {
      let data = try await session.api.get("/api/v1/finance/access")
      guard data["teamId"].text == session.api.teamID else { throw URLError(.badServerResponse) }
      return data
    }
    if settings == nil && (superAdmin || !access.data["roles"].items.isEmpty) { settings = "access" }
    let (pay, config) = try await (payroll, crm)
    let configure = config.data["teams"].items.contains { $0.id == session.api.teamID && $0["canConfigure"].yes }
    return Self(
      entities: home.entities,
      allowed: allowed(home, payroll: pay.data, clients: directory || configure, settings: settings),
      failed: home.failed || [source, config, pay, setup, access].contains(where: \.failed))
  }

  private static func allowed(
    _ home: FinanceHomeData, payroll: ChatValue, clients: Bool, settings: String?
  ) -> Set<String> {
    let cash = home.settings != .null
    let runs = payroll["runsVisible"].yes
    let staff = payroll["peopleVisible"].yes
    let actions = payroll["actions"].items
    let terms = actions.contains(.string("edit")) && payroll["allowedCommands"].items.contains(.string("terms"))
    let single = [
      ("/finance/live/invoices", home.allows("invoice")),
      ("/finance/live/invoices?tab=drafts", !home.allows("invoice") && home.drafts != .null),
      ("/finance/live/credits", home.allows("credit")),
      ("/finance/live/settlements", home.allows("settlement")),
      ("/finance/live/clients", clients),
      ("/finance/live/payroll", runs),
      ("/finance/live/payroll/people", staff),
      ("/finance/live/payroll/time", runs && staff && (terms || actions.contains(.string("export")))),
      ("/finance/live/month-end", cash || payroll["canExportPapers"].yes),
      ("/finance/live/general-ledger", home.ledger != .null)
    ]
    return Set(FinanceMenuSection.everyone + (cash ? FinanceMenuSection.cash : [])
      + single.filter { $0.1 }.map { $0.0 } + (settings.map { [FinanceMenuSection.settings + $0] } ?? []))
  }

  /// The section's address with the business this menu was opened for.
  func address(_ path: String) -> String {
    entities.invalid ? path + (path.contains("?") ? "&" : "?") + "entityId=" : entities.path(path)
  }
}

struct FinanceMenu: View {
  let session: FinanceSession
  let superAdmin: Bool

  private func load() async throws -> FinanceMenuData {
    try await FinanceMenuData.load(session, superAdmin: superAdmin)
  }

  var body: some View {
    FinanceRead(session: session, load: load) { data, current, refresh in
      NessieScreen(surface: .grouped, onRefresh: { await MainActor.run { refresh() } }, content: {
        if data.failed { NessieErrorState(financeSummaryCopy("state.unavailable"), layout: .inline, retry: refresh) }
        FinanceMenuRows(allowed: data.allowed) { path in
          if current() { session.open(data.address(path)) }
        }
      })
    }
  }
}

struct FinanceMenuRows: View {
  let allowed: Set<String>
  let open: (String) -> Void

  var body: some View {
    ForEach(FinanceMenuSection.groups.indices, id: \.self) { index in
      let group = FinanceMenuSection.groups[index]
      let rows = group.rows.filter { allowed.contains($0.path) }
      if !rows.isEmpty {
        NessieSection(group.title.map { financeSummaryCopy($0) }) {
          ForEach(rows) { row in
            NessieListRow(financeCopy(row.title), accessory: .chevron) { open(row.path) }
          }
        }
      }
    }
  }
}

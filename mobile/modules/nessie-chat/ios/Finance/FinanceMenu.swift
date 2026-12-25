import NessieUI
import SwiftUI

private struct FinanceMenuData {
  let home: FinanceHomeData
  let payroll: ChatValue
  let clients: Bool
  let settings: String?
  let failed: Bool

  static func load(_ session: FinanceSession, superAdmin: Bool) async throws -> Self {
    async let books = FinanceHomeData.load(session, includeReports: false)
    async let payroll = HomeSource.read(session, "payroll/access")
    async let clientsRead = HomeSource.read(enabled: true) {
      try await session.api.get("/api/v1/finance/clients/capabilities")
    }
    let home = try await books
    var settings: String?
    if home.settings != .null { settings = "banks" } else if home.canSetIssuer {
      settings = "issuer"
    } else if home.ledger != .null { settings = "ledger" }
    let needsSettings = settings == nil
    async let setupRead = HomeSource.read(session, "payroll/setup", enabled: needsSettings)
    async let accessRead = HomeSource.read(enabled: needsSettings && !superAdmin) {
      let data = try await session.api.get("/api/v1/finance/access")
      guard data["teamId"].text == session.api.teamID else { throw URLError(.badServerResponse) }
      return data
    }
    let source = try await clientsRead
    let caps = source.data
    let directory = caps["state"].text == "ready" && FinanceTeamRead(session: session).selected(caps["binding"])
      && caps["roles"].items.contains { $0["state"].text == "ready" }
    async let crm = HomeSource.read(enabled: !directory) {
      try await session.api.get("/api/v1/comms/crm-authorities")
    }
    let (setup, access, pay, config) = try await (setupRead, accessRead, payroll, crm)
    if settings == nil && setup.data != .null { settings = "employers" }
    if settings == nil && (superAdmin || !access.data["roles"].items.isEmpty) { settings = "access" }
    let configure = config.data["teams"].items.contains { $0.id == session.api.teamID && $0["canConfigure"].yes }
    let failed = home.failed || [source, config, pay, setup, access].contains(where: \.failed)
    return Self(home: home, payroll: pay.data, clients: directory || configure, settings: settings, failed: failed)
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
        MenuSections(data: data) { path in
          guard current() else { return }
          let entities = data.home.entities
          if entities.invalid {
            session.open(path + (path.contains("?") ? "&" : "?") + "entityId=")
          } else { session.open(entities.path(path)) }
        }
      })
    }
  }
}

private struct MenuSections: View {
  let data: FinanceMenuData
  let open: (String) -> Void
  private var home: FinanceHomeData { data.home }
  private var pay: ChatValue { data.payroll }
  private var cash: Bool { home.settings != .null }

  var body: some View {
    NessieSection {
      row("menu.overview", "")
      row("financeNativeSummary.myDesk", "/me")
    }
    if cash {
      NessieSection(financeSummaryCopy("groups.cash")) {
        row("menu.receipts", "/cash/receipts")
        row("menu.transactions", "/cash/transactions")
        row("menu.accounts", "/cash/accounts")
        row("financeNativeSummary.suppliersAndBills", "/cash/suppliers")
        row("cash.reconciliation", "/cash/reconciliation")
      }
    }
    sales
    people
    if cash || pay["canExportPapers"].yes || home.ledger != .null {
      NessieSection(financeSummaryCopy("groups.books")) {
        if cash || pay["canExportPapers"].yes { row("cashReports.monthEnd", "/month-end") }
        if cash {
          row("compliance.navLabel", "/compliance")
          row("menu.reports", "/cash/reports")
        }
        if home.ledger != .null { row("ledger.title", "/general-ledger") }
      }
    }
    if let settings = data.settings {
      NessieSection {
        NessieListRow(financeCopy("bankSettings.settings"), accessory: .chevron) {
          open("/admin/finance?section=" + settings)
        }
      }
    }
  }

  @ViewBuilder private var sales: some View {
    let invoices = home.allows("invoice")
    if invoices || home.drafts != .null || home.allows("credit") || home.allows("settlement") || data.clients {
      NessieSection(financeSummaryCopy("groups.sales")) {
        if invoices || home.drafts != .null {
          row("financeNativeSummary.invoices", invoices ? "/invoices" : "/invoices?tab=drafts")
        }
        if home.allows("credit") { row("financeNativeSummary.credits", "/credits") }
        if home.allows("settlement") { row("financeNativeSummary.settlements", "/settlements") }
        if data.clients { row("shell.navigation.comms", "/clients") }
      }
    }
  }

  @ViewBuilder private var people: some View {
    let runs = pay["runsVisible"].yes
    let staff = pay["peopleVisible"].yes
    let actions = pay["actions"].items
    let terms = actions.contains(.string("edit")) && pay["allowedCommands"].items.contains(.string("terms"))
    if runs || staff {
      NessieSection(financeSummaryCopy("groups.people")) {
        if runs { row("financePayroll.payroll", "/payroll") }
        if staff { row("financePayroll.people", "/payroll/people") }
        if runs && staff && (terms || actions.contains(.string("export"))) { row("payrollTime.title", "/payroll/time") }
      }
    }
  }

  private func row(_ key: String, _ path: String) -> some View {
    NessieListRow(financeCopy(key), accessory: .chevron) { open("/finance/live" + path) }
  }
}

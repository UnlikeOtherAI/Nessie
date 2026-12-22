/// The sections of Finance and the order they stand in. A person sees the ones they may open.
enum FinanceMenuSection {
  struct Row: Identifiable {
    let title: String
    let path: String
    var id: String { path }

    init(_ title: String, _ path: String) {
      self.title = title
      self.path = path
    }
  }

  struct Group {
    let title: String?
    let rows: [Row]
  }

  /// Everyone who may open Finance has these.
  static let everyone = ["/finance/live", "/finance/live/me"]
  static let cash = [
    "/finance/live/cash/receipts", "/finance/live/cash/transactions", "/finance/live/cash/accounts",
    "/finance/live/cash/suppliers", "/finance/live/cash/reconciliation", "/finance/live/compliance",
    "/finance/live/cash/reports"
  ]
  static let settings = "/admin/finance?section="

  static let groups = [
    Group(title: nil, rows: [
      Row("menu.overview", "/finance/live"), Row("financeNativeSummary.myDesk", "/finance/live/me")
    ]),
    Group(title: "groups.cash", rows: [
      Row("menu.receipts", "/finance/live/cash/receipts"),
      Row("menu.transactions", "/finance/live/cash/transactions"),
      Row("menu.accounts", "/finance/live/cash/accounts"),
      Row("financeNativeSummary.suppliersAndBills", "/finance/live/cash/suppliers"),
      Row("cash.reconciliation", "/finance/live/cash/reconciliation")
    ]),
    Group(title: "groups.sales", rows: [
      Row("financeNativeSummary.invoices", "/finance/live/invoices"),
      Row("financeNativeSummary.invoices", "/finance/live/invoices?tab=drafts"),
      Row("financeNativeSummary.credits", "/finance/live/credits"),
      Row("financeNativeSummary.settlements", "/finance/live/settlements"),
      Row("shell.navigation.comms", "/finance/live/clients")
    ]),
    Group(title: "groups.people", rows: [
      Row("financePayroll.payroll", "/finance/live/payroll"),
      Row("financePayroll.people", "/finance/live/payroll/people"),
      Row("payrollTime.title", "/finance/live/payroll/time")
    ]),
    Group(title: "groups.books", rows: [
      Row("cashReports.monthEnd", "/finance/live/month-end"),
      Row("compliance.navLabel", "/finance/live/compliance"),
      Row("menu.reports", "/finance/live/cash/reports"),
      Row("ledger.title", "/finance/live/general-ledger")
    ]),
    Group(title: nil, rows: ["banks", "issuer", "ledger", "employers", "access"].map {
      Row("bankSettings.settings", FinanceMenuSection.settings + $0)
    })
  ]
}

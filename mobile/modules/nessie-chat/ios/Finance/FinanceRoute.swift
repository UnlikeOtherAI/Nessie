import Foundation

/// Keep in step with packages/screen-bar/src/finance.ts. Never interpret an unknown query
/// as an unfiltered list or a malformed record address as a new submission.
struct FinanceRoute: Equatable {
  enum Section: String {
    case menu
    case monthEnd
    case ledger
    case movement
    case labels
    case reports
    case reporting
    case bookReceipt
    case cashPlans
    case payables
    case bank
    case banks
    case customers
    case drafts
    case preparations
    case documents
    case settlements
    case compliance
    case businesses
    case access
    case payrollSetup
    case issuer
    case payroll
    case receipts, expenseReview, ownPayslips, ownDetails, time, home, cash, cashEdit, cashLookup
  }

  let section: Section
  let path: String
  let params: [String: String]
  let recordID: String?

  /// Pages of one business's books. The others belong to the person or the team, or choose their own business.
  var books: Bool {
    let areas: [Section] = [.monthEnd, .ledger, .movement, .labels, .reports, .reporting, .bookReceipt, .cashPlans,
                            .payables, .bank, .banks, .expenseReview, .cash, .cashEdit, .cashLookup,
                            .payroll, .payrollSetup]
    return areas.contains(section) && !takesNoBusiness
  }

  /// A payroll import takes no business and writes to the default one, so its page names none.
  var takesNoBusiness: Bool { section == .payroll && path.hasSuffix("/import") }

  var staff: Bool { section == .expenseReview }
  var creating: Bool { path == "/finance/live/me/receipts/new" }
  // Missing receipt status means automatic selection. Clearing must explicitly request every status.
  var clearedCashFilters: [String: String] {
    var fields = params.filter { $0.key == "entityId" }
    if cashArea == "receipts" { fields["status"] = "all" }
    return fields
  }

  var page: Int { Int(params["page"] ?? "") ?? 1 }
  var title: String {
    if section == .monthEnd { return financeCopy("cashReports.monthEnd") }
    if section == .ledger { return financeCopy("ledger.title") }
    if section == .movement { return financeCopy(recordID == nil ? "menu." + cashArea : "cash.movement") }
    if section == .labels { return financeCopy("bankSettings.tabs.labels") }
    if section == .reports { return financeCopy("menu.reports") }
    if section == .reporting { return financeCopy("reporting.settings") }
    if section == .bookReceipt { return financeCopy(recordID == nil ? "cash.action.receipt" : "cash.receiptDetails") }
    if section == .cashPlans { return financeCopy("menu." + cashArea) }
    if section == .payables { return financeCopy(recordID == nil ? "payables.unpaidBills" : "payables.bills") }
    if section == .bank { return financeCopy(path.hasSuffix("/import") ? "cash.action.import" : "cash.reconciliation") }
    if section == .banks { return financeCopy("bankSettings.tabs.banks") }
    if section == .customers {
      return financeCopy(path == "/finance/live/clients" ? "live.chooseClient" : "live.clientFinance")
    }
    if section == .drafts { return financeCopy(recordID != nil ? "drafts.editorTitle" : "drafts.title") }
    if section == .preparations { return financeCopy("financeNativeActions.preparation.inventory") }
    if section == .documents {
      let kind = path.hasPrefix("/finance/live/credits") ? "credit" : "invoice"
      return financeCopy("financeNativeDocuments." + kind + (recordID == nil ? ".inventory" : ".detail"))
    }
    if section == .settlements {
      return financeCopy("financeNativeSettlements." + (recordID == nil ? "title" : "receiptTitle"))
    }
    if section == .compliance { return financeCopy("compliance.title") }
    if section == .businesses { return financeCopy("entities.title") }
    if section == .access { return financeCopy("access.title") }
    if section == .payrollSetup { return financeCopy("payrollSetup." + (params["section"] ?? "payroll")) }
    if section == .issuer { return financeCopy("financeNativeIssuer.title") }
    if section == .payroll {
      if path.hasPrefix("/finance/live/payroll/people") { return financeCopy("financePayroll.people") }
      return financeCopy(path.contains("/payslips/") ? "financePayroll.payslip" : "financePayroll.payroll")
    }
    if section == .cashLookup { return financeCopy("cash.operationLookup") }
    if section == .cashEdit { return financeCopy("cash.action." + cashAction) }
    if section == .cash { return financeCopy(recordID == nil ? "menu." + cashArea : "cash.ledger") }
    if section == .home || section == .menu { return financeCopy("title") }
    if section == .time { return financeCopy("payrollTime.title") }
    if section == .ownDetails { return financeCopy("financePayroll.details.title") }
    if section == .ownPayslips { return financeCopy(recordID == nil ? "employee.payslips" : "financePayroll.payslip") }
    if creating { return financeCopy("cash.action.receipt") }
    if recordID != nil { return financeCopy("cash.receipt") }
    return financeCopy(staff ? "employee.queue" : "employee.title")
  }

  private static func fields(_ address: String) -> [String: String]? {
    guard !address.contains("#"), !address.contains("\\"), !address.contains(where: \.isNewline),
      let url = URLComponents(string: address.replacingOccurrences(of: "+", with: "%20")) else { return nil }
    var query = [String: String]()
    let documents = ["/finance/live/invoices", "/finance/live/credits", "/finance/live/settlements"]
      .contains { url.path == $0 || url.path == $0 + "/preparations" }
    let drafts = (url.queryItems ?? []).contains { $0.name == "tab" && $0.value == "drafts" }
    for item in url.queryItems ?? [] {
      if documents, item.name == "trail", !drafts {
        guard let token = item.value, DocumentCursor.valid(token) else { return nil }
        query[item.name] = (query[item.name].map { $0 + "," } ?? "") + token
        continue
      }
      guard query[item.name] == nil else { return nil }
      query[item.name] = item.value ?? ""
    }
    if let raw = query["page"], !documents {
      guard let value = Int(raw), String(value) == raw, (1...1_000_000).contains(value) else { return nil }
    }
    return query
  }

  init?(_ address: String) {
    guard var query = Self.fields(address) else { return nil }
    var path = ChatPath.pathname(address)
    // The web redirects this retired address to the reporting settings.
    if path == "/finance/live/cash/preferences", query["section"] == nil {
      path = "/admin/finance"
      query["section"] = "reporting"
    }
    func only(_ keys: String...) -> Bool { query.keys.allSatisfy(keys.contains) }
    self.path = path
    params = query
    if ["/finance", "/finance/live"].contains(path), only("entityId") {
      section = path == "/finance" ? .menu : .home
      recordID = nil
    } else if path == "/finance/live/month-end", only("month", "entityId") {
      if let month = query["month"], FinanceMonth(month) == nil { return nil }
      section = .monthEnd
      recordID = nil
    } else if let ledger = LedgerAddress(path: path, params: query) {
      section = .ledger
      recordID = ledger.journal
    } else if let bank = BankAddress(path: path, params: query) {
      section = .bank
      recordID = bank.record
    } else if path == "/admin/finance", (query["section"] ?? "banks") == "banks",
      only("section", "entityId", "bankReturn") {
      section = .banks
      recordID = query["bankReturn"]?.lowercased()
    } else if let document = Self.commercial(path, query: query) {
      section = document.0
      recordID = document.1
    } else if let settlement = SettlementAddress(path: path, query: query) {
      section = .settlements
      recordID = settlement.id
    } else if path == "/finance/live/compliance", only("entityId", "tab"),
      ["deadlines", "registers", "catalogue"].contains(query["tab"] ?? "deadlines") {
      section = .compliance
      recordID = nil
    } else if path == "/admin/finance", let settings = Self.settings(query) {
      section = settings.0
      recordID = settings.1
    } else if Self.issuer(path, query: query) {
      section = .issuer
      recordID = nil
    } else if let payroll = Self.staffPayroll(path, query: query) {
      section = payroll.0
      recordID = payroll.1
    } else if let cash = Self.cashSection(path, query: query) {
      section = cash.0
      recordID = cash.1
    } else if let personal = Self.employee(path, query: query) {
      section = personal.0
      recordID = personal.1
    } else { return nil }
    if let recordID, UUID(uuidString: recordID) == nil { return nil }
  }
}

extension FinanceRoute {
  private static func staffRun(
    _ path: String, query: [String: String], fields: Set<String>
  ) -> (Section, String?)? {
    let root = "/finance/live/payroll"
    if path == root, fields.isSubset(of: ["tab"]), ["runs", "attention"].contains(query["tab"] ?? "runs") {
      return (.payroll, nil)
    }
    if path == root + "/runs/new" {
      let paired = fields == ["from", "person"] && fields.allSatisfy { UUID(uuidString: query[$0] ?? "") != nil }
      return fields.isEmpty || paired ? (.payroll, nil) : nil
    }
    guard path.hasPrefix(root + "/") else { return nil }
    let parts = path.dropFirst(root.count + 1).split(separator: "/", omittingEmptySubsequences: false)
    guard parts.count > 1, UUID(uuidString: String(parts[1])) != nil else { return nil }
    let id = parts[1].lowercased()
    if parts[0] == "payslips", parts.count == 2, fields.isEmpty { return (.payroll, id) }
    guard parts[0] == "runs" else { return nil }
    return runChild(parts.dropFirst(2).map(String.init), query: query, fields: fields) ? (.payroll, id) : nil
  }

  private static func runChild(_ parts: [String], query: [String: String], fields: Set<String>) -> Bool {
    if parts.isEmpty {
      let tabs = ["people", "changes", "totals", "payments", "history"]
      return fields.isSubset(of: ["tab"]) && tabs.contains(query["tab"] ?? "people")
    }
    if parts == ["import"] {
      return fields.isSubset(of: ["kind", "import"]) && (query["kind"] ?? "hours") == "hours"
        && (query["import"] == nil || UUID(uuidString: query["import"] ?? "") != nil)
    }
    guard fields.isEmpty else { return false }
    if parts == ["correct"] { return true }
    return parts.count == 2 && parts[0] == "people" && UUID(uuidString: parts[1]) != nil
  }

  private static func staffPayroll(_ path: String, query: [String: String]) -> (Section, String?)? {
    let people = "/finance/live/payroll/people"
    let fields = Set(query.keys).subtracting(["entityId"])
    if !path.hasPrefix(people) { return staffRun(path, query: query, fields: fields) }
    if path == people + "/import" {
      let history = fields.isSubset(of: ["view"]) && (query["view"] ?? "history") == "history"
      let receipt = fields == ["import"] && UUID(uuidString: query["import"] ?? "") != nil
      return history || receipt ? (.payroll, nil) : nil
    }
    if path == people || path == people + "/new" { return fields.isEmpty ? (.payroll, nil) : nil }
    guard path.hasPrefix(people + "/") else { return nil }
    let id = String(path.dropFirst(people.count + 1)).lowercased()
    guard UUID(uuidString: id) != nil else { return nil }
    if query["tab"] == "tax" { return fields == ["tab"] ? (.payroll, id) : nil }
    guard (query["tab"] ?? "contract") == "contract", fields.isSubset(of: ["tab", "change", "reviewTerm"])
    else { return nil }
    if let mode = query["change"] {
      return query["reviewTerm"] == nil && ["dated", "terms"].contains(mode) ? (.payroll, id) : nil
    }
    if let term = query["reviewTerm"], UUID(uuidString: term) == nil { return nil }
    return (.payroll, id)
  }
}

extension FinanceRoute {
  private static func issuer(_ path: String, query: [String: String]) -> Bool {
    let embedded = path == "/admin/finance" && query["section"] == "issuer"
    guard embedded || path == "/finance/live/issuer",
      ["identity", "tax", "appearance", "series"].contains(query["tab"] ?? "identity"),
      query.keys.allSatisfy({ ["entityId", "tab", "proposal"].contains($0) || (embedded && $0 == "section") })
    else { return false }
    return query["proposal"].map { UUID(uuidString: $0) != nil } ?? true
  }

  private static func settings(_ query: [String: String]) -> (Section, String?)? {
    func only(_ keys: String...) -> Bool { query.keys.allSatisfy(keys.contains) }
    if query["section"] == "employers", only("section", "entityId", "employer") {
      return (.payrollSetup, query["employer"] == "new" ? nil : query["employer"])
    }
    guard only("section", "entityId") else { return nil }
    switch query["section"] {
    case "entities": return (.businesses, nil)
    case "access": return (.access, nil)
    case "payroll": return (.payrollSetup, nil)
    default: return nil
    }
  }

  private static func commercial(_ path: String, query: [String: String]) -> (Section, String?)? {
    func only(_ keys: String...) -> Bool { query.keys.allSatisfy(keys.contains) }
    if path == "/finance/live/clients", only("role", "entityId"),
      ["business", "person"].contains(query["role"] ?? "business") {
      return (.customers, nil)
    }
    if only("entityId"), CustomerAddress(path) != nil { return (.customers, nil) }
    if let draft = DraftAddress(path: path, params: query) { return (.drafts, draft.id) }
    if let preparation = PreparationAddress(path: path, query: query) { return (.preparations, preparation.id) }
    if let document = IssuedAddress(path: path, query: query) { return (.documents, document.id) }
    return nil
  }

  private static func cashSection(_ path: String, query: [String: String]) -> (Section, String?)? {
    func only(_ keys: String...) -> Bool { query.keys.allSatisfy(keys.contains) }
    if let movement = Self.movement(path, query: query) {
      return (.movement, movement.isEmpty ? nil : movement)
    } else if path == "/admin/finance", query["section"] == "labels", only("section", "entityId") {
      return (.labels, nil)
    } else if path == "/finance/live/cash/reports", ReportAddress.valid(query) {
      return (.reports, nil)
    } else if path == "/admin/finance", query["section"] == "reporting",
      only("section", "entityId", "ratePage", "rateFrom", "rateTo", "rateDate"), RateSelection.valid(query) {
      return (.reporting, nil)
    } else if path == "/finance/live/cash/receipts/edit/receipt",
      Self.cashList("/finance/live/cash/receipts", query: query) != nil {
      return (.bookReceipt, nil)
    } else if path.hasPrefix("/finance/live/cash/receipts/"), only("page", "proposal", "entityId") {
      if let proposal = query["proposal"], UUID(uuidString: proposal) == nil { return nil }
      return (.bookReceipt, String(path.dropFirst("/finance/live/cash/receipts/".count)).lowercased())
    } else if let plan = CashPlanAddress(path: path, params: query) {
      return (.cashPlans, plan.id)
    } else if let supplier = Self.supplier(path, query: query) {
      return (.payables, supplier.isEmpty ? nil : supplier)
    } else if path == "/finance/live/cash/operations", only("key", "entityId") {
      return (.cashLookup, query["key"]?.lowercased())
    } else if let edit = Self.editor(path, query: query) {
      return (.cashEdit, edit.count == 2 ? edit.last : nil)
    } else if let cash = Self.cashList(path, query: query) {
      return (.cash, cash.count == 2 ? cash.last : nil)
    }
    return nil
  }

  private static func supplier(_ path: String, query: [String: String]) -> String? {
    let root = "/finance/live/cash/suppliers/"
    guard path.hasPrefix(root) else { return nil }
    if path == root + "bills" {
      guard query.keys.allSatisfy({ ["since", "until", "page", "entityId"].contains($0) }),
        [query["since"], query["until"]].compactMap({ $0 }).allSatisfy(LedgerAddress.day),
        (query["since"] ?? "") <= (query["until"] ?? "9999-12-31") else { return nil }
      return ""
    }
    let supplier = String(path.dropFirst(root.count))
    guard UUID(uuidString: supplier) != nil, query.allSatisfy({ key, value in
      key == "page" || key == "entityId" || (["bill", "proposal"].contains(key) && UUID(uuidString: value) != nil)
    }) else { return nil }
    return supplier.lowercased()
  }

  private static func employee(_ path: String, query: [String: String]) -> (Section, String?)? {
    func only(_ keys: String...) -> Bool { query.keys.allSatisfy(keys.contains) }
    if Self.timeRoute(path, query: query) {
      return (.time, nil)
    } else if path == "/finance/live/me", query["tab"] == "details", only("tab", "entityId") {
      return (.ownDetails, nil)
    } else if path == "/finance/live/me", query["tab"] == "payslips", only("tab", "entityId") {
      return (.ownPayslips, nil)
    } else if path.hasPrefix("/finance/live/me/payslips/"), only("entityId") {
      return (.ownPayslips, String(path.dropFirst("/finance/live/me/payslips/".count)))
    } else if path == "/finance/live/cash/receipts", query["tab"] == "review",
      only("page", "tab", "submission", "entityId") {
      return (.expenseReview, query["submission"])
    } else if path == "/finance/live/me", only("page", "tab", "entityId"), (query["tab"] ?? "receipts") == "receipts" {
      return (.receipts, nil)
    } else if path == "/finance/live/me/receipts/new", only("draft", "entityId") {
      if let key = query["draft"], UUID(uuidString: key) == nil { return nil }
      return (.receipts, nil)
    } else if path.hasPrefix("/finance/live/me/receipts/"), only("entityId") {
      return (.receipts, String(path.dropFirst("/finance/live/me/receipts/".count)))
    } else { return nil }
  }

  var cashArea: String { String(path.split(separator: "/").dropFirst(3).first ?? "") }

  var cashAction: String { String(path.split(separator: "/").last ?? "") }

  private static func movement(_ path: String, query: [String: String]) -> String? {
    let base = "/finance/live/cash/"
    guard query.keys.allSatisfy({ ["proposal", "entityId"].contains($0) }) else { return nil }
    if let id = query["proposal"] {
      guard UUID(uuidString: id) != nil else { return nil }
      if path == base + "transactions" || path == base + "accounts" { return "" }
    }
    let prefix = base + "transactions/"
    guard path.hasPrefix(prefix) else { return nil }
    let id = String(path.dropFirst(prefix.count))
    return UUID(uuidString: id) == nil ? nil : id.lowercased()
  }

  private static func editor(_ path: String, query: [String: String]) -> [String]? {
    let parts = path.components(separatedBy: "/edit/")
    guard parts.count == 2, let cash = cashList(parts[0], query: query) else { return nil }
    let actions: [String]
    switch cash.first {
    case "accounts" where cash.count == 2:
      actions = ["entry", "transfer", "renameAccount", "archiveAccount", "reactivateAccount"]
    case "accounts": actions = ["account"]
    case "transactions": actions = ["entry", "transfer"]
    case "suppliers": actions = ["supplier"]
    default: return nil
    }
    return actions.contains(parts[1]) ? cash : nil
  }

  private static func cashList(_ path: String, query: [String: String]) -> [String]? {
    let root = "/finance/live/cash/"
    guard path.hasPrefix(root) else { return nil }
    let parts = path.dropFirst(root.count).split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    guard let area = parts.first, ["accounts", "transactions", "receipts", "suppliers"].contains(area),
      parts.count == 1 || (parts.count == 2 && area == "accounts") else { return nil }
    for (key, value) in query {
      switch key {
      case "page", "entityId": continue
      case "search" where value.utf16.count <= 160: continue
      case "since", "until":
        guard value.range(of: #"\A[0-9]{4}-[0-9]{2}-[0-9]{2}\z"#, options: .regularExpression) != nil
        else { return nil }
      case "status" where area == "receipts" && ["unposted", "posted", "voided", "all"].contains(value): continue
      case "categoryId", "tagId", "schedule":
        guard area == "transactions", UUID(uuidString: value) != nil else { return nil }
      default: return nil
      }
    }
    return parts
  }

  private static func timeRoute(_ path: String, query: [String: String]) -> Bool {
    let own = path == "/finance/live/me" && query["tab"] == "time"
    guard own || path == "/finance/live/payroll/time" else { return false }
    let ids = own ? ["period", "person"] : ["period", "person", "department"]
    return query.allSatisfy { key, value in
      key == "entityId" || (own && key == "tab") || (ids.contains(key) && UUID(uuidString: value) != nil)
    }
  }
}

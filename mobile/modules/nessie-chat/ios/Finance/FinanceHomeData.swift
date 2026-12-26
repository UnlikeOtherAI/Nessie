import Foundation

/// The business this person last chose in this team, kept as the web keeps it, so that every Finance
/// address without an `entityId` opens it. Finance keeps it, and which business is the team's default, on the device.
enum FinanceBusiness {
  private static func key(_ session: FinanceSession) -> String {
    PersonStore.key("finance.entity." + session.api.teamID, user: session.api.userID)
  }

  static func chosen(_ session: FinanceSession) -> String? { UserDefaults.standard.string(forKey: key(session)) }

  static func choose(_ id: String?, _ session: FinanceSession) {
    UserDefaults.standard.set(id, forKey: key(session))
  }

  /// Forgets a remembered business that is no longer there. True when there was one.
  @discardableResult static func gone(_ entities: FinanceEntities, _ session: FinanceSession) -> Bool {
    guard entities.visible, let id = chosen(session), id != entities.id else { return false }
    choose(nil, session)
    return true
  }

  private static func defaultKey(_ session: FinanceSession) -> String {
    PersonStore.key("finance.entity.default." + session.api.teamID, user: session.api.userID)
  }

  /// The team's default business, as it was last read. A retry after a restart must find its own request.
  static func teamDefault(_ session: FinanceSession) -> String? {
    UserDefaults.standard.string(forKey: defaultKey(session))
  }

  private static func severalKey(_ session: FinanceSession) -> String {
    PersonStore.key("finance.entity.several." + session.api.teamID, user: session.api.userID)
  }

  /// Whether the team keeps books for more than one business, as it was last read.
  static func several(_ session: FinanceSession) -> Bool {
    UserDefaults.standard.bool(forKey: severalKey(session))
  }

  static func learn(_ teamDefault: String, several: Bool, _ session: FinanceSession) {
    UserDefaults.standard.set(teamDefault, forKey: defaultKey(session))
    UserDefaults.standard.set(several, forKey: severalKey(session))
  }
}

extension FinanceSession {
  /// The business whose books this page reads and writes. A request or a retry names it, the team's
  /// default included, so it stays with its books whichever business is the default by then.
  var business: String? {
    if route.takesNoBusiness { return nil }
    return FinanceBookPath.current(route.params["entityId"], FinanceBusiness.chosen(self),
                                   FinanceBusiness.teamDefault(self))
  }

  /// The shown books are the default business's, the only ones a payroll import writes to.
  var defaultBooks: Bool { business == nil || business == FinanceBusiness.teamDefault(self) }

  func booked(_ path: String) -> String { FinanceBookPath.named(path, business) }
}

struct FinanceEntities {
  let rows: [ChatValue]
  let id: String?
  let invalid: Bool
  let visible: Bool

  init(_ page: ChatValue, requested: String?, session: FinanceSession) throws {
    visible = page != .null
    let active = page["entities"].items.filter { $0["archivedAt"] == .null }
    let scope = FinanceTeamRead(session: session)
    guard page == .null || (scope.selected(page) && page["entities"] == .array(page["entities"].items)),
      Set(active.map(\.id)).count == active.count,
      active.allSatisfy({ scope.selected($0) && UUID(uuidString: $0.id) != nil && !$0["slug"].text.isEmpty })
    else { throw URLError(.badServerResponse) }
    if visible { FinanceBusiness.learn(page["defaultEntityId"].text, several: active.count > 1, session) }
    rows = active
    if let requested {
      let key = requested.trimmingCharacters(in: .whitespacesAndNewlines)
      let matches = active.filter { $0.id == key || $0["slug"].text == key }
      id = matches.count == 1 ? matches.first?.id : nil
      invalid = id == nil
    } else {
      // A business the person can no longer see gives way to the team's default.
      let chosen = FinanceBusiness.chosen(session)
      id = [chosen, page["defaultEntityId"].text].lazy.compactMap { wanted in
        active.first(where: { $0.id == wanted })?.id
      }.first ?? active.first?.id
      invalid = false
    }
  }

  func path(_ address: String) -> String { Self.path(address, id) }

  static func path(_ address: String, _ id: String?) -> String {
    guard let id else { return address }
    return address + (address.contains("?") ? "&" : "?") + "entityId=" + id
  }
}

/// Each source admits the viewer independently. A denied cash book must never hide a permitted payroll desk.
struct HomeSource {
  let data: ChatValue
  let failed: Bool
  static let absent = Self(data: .null, failed: false)

  static func read(
    _ session: FinanceSession, _ path: String, enabled: Bool = true, anyBusiness: Bool = false
  ) async throws -> Self {
    try await read(enabled: enabled) { try await session.scoped(path, anyBusiness: anyBusiness) }
  }

  static func read(enabled: Bool, load: () async throws -> ChatValue) async throws -> Self {
    guard enabled else { return .absent }
    do {
      let data = try await load()
      return Self(data: data, failed: false)
    } catch let error as ChatFailure where error.status == 403 {
      return .absent
    } catch {
      try Task.checkCancellation()
      return Self(data: .null, failed: true)
    }
  }
}

struct FinanceHomeData {
  let entities: FinanceEntities
  let failed: Bool
  let settings: ChatValue
  let context: ChatValue
  let drafts: ChatValue
  let cash: ChatValue
  let overview: ChatValue
  let ledger: ChatValue
  let started: Bool

  var canSetIssuer: Bool { allows("issuer", "admin") }
  var first: Bool { !started && !failed && (settings["write"].yes || settings["reconcile"].yes || canSetIssuer) }
  var own: Bool {
    settings == .null && ledger == .null && drafts == .null && context["admittedActions"].items.isEmpty
  }
  var balances: Bool {
    context["ledger"] != .null && ["invoice", "credit", "settlement"].allSatisfy { allows($0) }
  }

  func allows(_ resource: String, _ action: String = "view") -> Bool {
    context["admittedActions"].items.contains {
      $0["resourceType"].text == "finance_" + resource && $0["action"].text == action
    }
  }

  static func load(_ session: FinanceSession, includeReports: Bool = true) async throws -> Self {
    let requestedEntity = session.route.params["entityId"]
    let defaultEntity = requestedEntity == nil
    let used = session.business
    let chosen = defaultEntity ? FinanceBusiness.chosen(session) : nil
    async let entities = HomeSource.read(session, "entities")
    // The menu asks only what the person may do, which is the same for every business.
    let menu = !includeReports
    async let settings = HomeSource.read(session, "cash?area=preferences&page=1&search=", anyBusiness: menu)
    async let ledger = HomeSource.read(session, "general-ledger", anyBusiness: menu)
    async let caps = HomeSource.read(session, "drafts/capabilities")
    async let homeRead = HomeSource.read(session, "cash/reports/home", enabled: includeReports)
    async let overviewRead = HomeSource.read(session, "cash/reports/overview", enabled: includeReports)
    async let defaultNative = HomeSource.read(
      session, FinanceEntities.path("native/context", chosen), enabled: defaultEntity)
    async let defaultInventory = HomeSource.read(enabled: includeReports && defaultEntity) {
      try await session.draftInventory(FinanceEntities.path("drafts?limit=1", chosen), limit: 1)
    }

    let source = try await entities
    let selection = try FinanceEntities(source.data, requested: requestedEntity, session: session)
    if defaultEntity {
      FinanceBusiness.gone(selection, session)
      // The books above were read for a business that is gone, or one that is no longer the default.
      if let used, used != session.business { return try await load(session, includeReports: includeReports) }
    }
    let valid = !selection.invalid && !source.failed

    let context: HomeSource
    let drafts: HomeSource
    let (prefs, access, rawHome, rawOverview, books) = try await (settings, caps, homeRead, overviewRead, ledger)
    if defaultEntity {
      let (nativeData, invData) = try await (defaultNative, defaultInventory)
      context = valid ? nativeData : .absent
      drafts = (includeReports && valid && access.data != .null) ? invData : .absent
    } else {
      async let scopedNative = HomeSource.read(session, selection.path("native/context"), enabled: valid)
      async let scopedInventory = HomeSource.read(enabled: includeReports && valid && access.data != .null) {
        try await session.draftInventory(selection.path("drafts?limit=1"), limit: 1)
      }
      (context, drafts) = try await (scopedNative, scopedInventory)
    }
    let cash = (includeReports && prefs.data != .null) ? rawHome : .absent
    let report = (includeReports && prefs.data != .null) ? rawOverview : .absent
    // An address that names no business of this team has its own message.
    let inputs = selection.invalid ? [source] : [source, prefs, access, context, cash, report, books, drafts]
    try validate(prefs.data, context.data, cash.data, report.data, selection)
    let started = cash.data["started"].yes || context.data["ledger"] != .null
      || books.data["book"] != .null || !drafts.data["drafts"].items.isEmpty
    return Self(entities: selection, failed: inputs.contains(where: \.failed),
                settings: prefs.data, context: context.data, drafts: access.data, cash: cash.data,
                overview: report.data, ledger: books.data, started: started)
  }

  private static func validate(
    _ prefs: ChatValue, _ context: ChatValue, _ cash: ChatValue, _ report: ChatValue, _ selection: FinanceEntities
  ) throws {
    guard prefs == .null || (prefs["area"].text == "preferences" && prefs["page"] == .number(1)),
      context == .null || (context["contractVersion"] == .number(1)
        && (selection.id == nil || selection.id == context["entity"].id)
        && (context["ledger"] == .null || UUID(uuidString: context["ledger"].id) != nil)),
      cash == .null || (cash["started"] == .flag(cash["started"].yes) &&
        ["awaitingEntry", "unmatchedLines"].allSatisfy { (0...Int(Int32.max)).contains(cash[$0].count) &&
          cash[$0] == .number(Double(cash[$0].count)) }),
      report == .null || (report["balances"] == .array(report["balances"].items) && !report["through"].text.isEmpty)
    else { throw URLError(.badServerResponse) }
  }
}

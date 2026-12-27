import NessieUI
import SwiftUI

func financeCopy(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "Finance")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

struct FinanceSession {
  let api: ChatAPI
  let route: FinanceRoute
  let action: ChatAction
  let revision: Int
  let sessionID: String

  var active: Bool { api.isActive && api.credentialRevision == revision }

  func open(_ address: String) {
    if active { action("navigate", FinanceBookPath.record(address, FinanceBusiness.several(self) ? business : nil)) }
  }

  func scoped(_ path: String, body: [String: Any]? = nil, anyBusiness: Bool = false) async throws -> ChatValue {
    guard active else { throw CancellationError() }
    let address = anyBusiness ? path : booked(path)
    let data = try await api.get("/api/v1/finance/" + address, body == nil ? "GET" : "POST", body)
    try Task.checkCancellation()
    guard active, data["organizationId"].text == api.organizationID, data["teamId"].text == api.teamID
    else { throw URLError(.badServerResponse) }
    return data
  }
}

/// RAM-only, foreground-scoped Finance admission lease. Never persisted to disk, strictly bounded to
/// 30 seconds from dispatch, only stored once terms are accepted, and wiped on background/revocation.
enum FinanceAdmissionLease {
  struct Entry {
    let status: ChatValue
    let sessionID: String
    let superAdmin: Bool
    let startedAt: ContinuousClock.Instant
    let expiry: ContinuousClock.Instant
  }

  private static let lock = NSLock()
  private static var entries: [String: Entry] = [:]

  static func key(for api: ChatAPI, language: String) -> String {
    [api.endpoint.absoluteString, api.userID, api.organizationID, api.teamID,
     api.generation, String(api.credentialRevision), language].joined(separator: "|")
  }

  static func valid(for api: ChatAPI, language: String, now: ContinuousClock.Instant = .now) -> Entry? {
    guard api.isActive else { clear(); return nil }
    let cacheKey = key(for: api, language: language)
    lock.lock()
    defer { lock.unlock() }
    guard let entry = entries[cacheKey], now < entry.expiry else {
      entries.removeValue(forKey: cacheKey)
      return nil
    }
    return entry
  }

  static func store(
    for api: ChatAPI, language: String, status: ChatValue, sessionID: String,
    superAdmin: Bool, startedAt: ContinuousClock.Instant
  ) {
    guard api.isActive, status["accepted"].yes else { return }
    let expiry = startedAt + .seconds(30)
    guard ContinuousClock.now < expiry else { return }
    let cacheKey = key(for: api, language: language)
    lock.lock()
    entries[cacheKey] = Entry(
      status: status, sessionID: sessionID, superAdmin: superAdmin,
      startedAt: startedAt, expiry: expiry
    )
    lock.unlock()
  }

  static func clear() {
    lock.lock()
    entries.removeAll()
    lock.unlock()
  }
}

struct FinancePage: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.scenePhase) private var phase
  @ObservedObject var api: ChatAPI
  let route: FinanceRoute
  let action: ChatAction
  @Environment(\.nativeListColumn) private var listColumn
  @State private var visible = false

  var body: some View {
    Group {
      if visible && phase == .active && api.isActive {
        FinanceAdmission(api: api, route: route, action: action)
          .id(api.credentialRevision)
          .id(ObjectIdentifier(api))
          .id(api.path)
      } else { NessieSpinner(financeCopy("cash.loading")) }
    }
    .modifier(FinanceFileHost())
    .modifier(FinanceLeaveGuard { action("back", "") })
    .id(ObjectIdentifier(api))
    .id(api.path)
    .navigationTitle(route.title)
    .navigationBarTitleDisplayMode(.inline)
    .nessieScope(listColumn ? .navigation : .content)
    .nessieAppearance(palette)
    .onAppear { visible = true }
    .onDisappear { visible = false }
    .onChange(of: phase) { _, next in
      if next != .active { FinanceAdmissionLease.clear() }
    }
    .onChange(of: api.credentialRevision) { _, _ in FinanceAdmissionLease.clear() }
    .privacySensitive()
    .accessibilityIdentifier("nessie.native.finance")
  }
}

/// How one read of the terms ended: they hold, it failed on the way, or there is nothing more to ask.
private enum AdmissionRead { case renewed, failed, ended }

/// Admits the Finance route in parallel (`/api/auth/me` + `terms/status`) and reuses an active
/// foreground RAM lease within its 30-second window while silently re-verifying in the background.
private struct FinanceAdmission: View {
  @Environment(\.nativeListColumn) private var listColumn
  let api: ChatAPI
  let route: FinanceRoute
  let action: ChatAction
  @State private var status: ChatValue?
  @State private var sessionID = ""
  @State private var superAdmin = false
  @State private var leaseExpiry: ContinuousClock.Instant?
  @State private var retry = 0
  @State private var errorKey: String?

  init(api: ChatAPI, route: FinanceRoute, action: @escaping ChatAction) {
    self.api = api
    self.route = route
    self.action = action
    let language = chatLocale().language.languageCode?.identifier == "cs" ? "cs" : "en"
    if let leased = FinanceAdmissionLease.valid(for: api, language: language) {
      _status = State(initialValue: leased.status)
      _sessionID = State(initialValue: leased.sessionID)
      _superAdmin = State(initialValue: leased.superAdmin)
      _leaseExpiry = State(initialValue: leased.expiry)
    }
  }

  var body: some View {
    Group {
      if let errorKey {
        NessieErrorState(financeCopy(errorKey)) {
          FinanceAdmissionLease.clear()
          retry += 1
        }
      } else if let status {
        if status["accepted"].yes {
          let session = FinanceSession(api: api, route: route, action: action,
                                       revision: api.credentialRevision, sessionID: sessionID)
          Group {
            switch route.section {
            case .receipts, .expenseReview: FinanceReceipts(session: session)
            case .ownPayslips: FinancePayslips(session: session)
            case .ownDetails: FinancePayrollDetails(session: session)
            case .monthEnd: FinanceMonthEnd(session: session)
            case .ledger: FinanceLedger(session: session)
            case .movement:
              if route.recordID == nil { FinanceCashList(session: session) } else { CashMovement(session: session) }
            case .labels: CashLabels(session: session)
            case .reports: FinanceReports(session: session)
            case .reporting: CashReporting(session: session)
            case .bookReceipt: CashReceiptPage(session: session)
            case .cashPlans: CashPlans(session: session)
            case .payables: Payables(session: session)
            case .bank: FinanceBank(session: session)
            case .banks: BankConnections(session: session)
            case .customers: FinanceCustomers(session: session)
            case .drafts: FinanceDrafts(session: session)
            case .preparations: FinancePreparations(session: session)
            case .documents: FinanceDocuments(session: session)
            case .settlements: FinanceSettlements(session: session)
            case .compliance: FinanceCompliance(session: session)
            case .businesses: FinanceBusinesses(session: session)
            case .access: FinanceAccess(session: session)
            case .payrollSetup: FinancePayrollSetup(session: session)
            case .issuer: FinanceIssuer(session: session)
            case .payroll: StaffPayroll(session: session)
            case .cashLookup: CashLookup(session: session)
            case .cashEdit: CashEditor(session: session)
            case .cash: FinanceCashList(session: session)
            case .menu where listColumn || UIDevice.current.userInterfaceIdiom != .pad:
              FinanceMenu(session: session, superAdmin: superAdmin)
            case .home, .menu: FinanceHome(session: session)
            case .time: FinanceTime(session: session)
            }
          }
          .modifier(FinanceBookScope(session: session))
        } else if listColumn {
          // The page beside this column asks for the terms. The menu follows once they are accepted, as on the web.
          Color.clear.accessibilityHidden(true)
        } else {
          FinanceTerms(api: api, document: status["document"], path: route.path,
                       decline: { action("navigate", "/channels") })
            .id(status["document"]["contentSha256"].text)
        }
      } else { NessieSpinner(financeCopy("cash.loading")) }
    }
    .onReceive(NotificationCenter.default.publisher(for: FinanceTerms.accepted)) { _ in
      FinanceAdmissionLease.clear()
      retry += 1
    }
    .task(id: retry) { await admit() }
    .task(id: leaseExpiry) {
      guard let end = leaseExpiry else { return }
      try? await ContinuousClock().sleep(until: end)
      if !Task.isCancelled && leaseExpiry == end {
        FinanceAdmissionLease.clear()
        status = nil
      }
    }
  }

  @MainActor private func admit() async {
    let language = chatLocale().language.languageCode?.identifier == "cs" ? "cs" : "en"
    var background = false
    if retry == 0, let leased = FinanceAdmissionLease.valid(for: api, language: language) {
      status = leased.status
      sessionID = leased.sessionID
      superAdmin = leased.superAdmin
      leaseExpiry = leased.expiry
      background = true
      let recheckAt = leased.startedAt + .seconds(5)
      if ContinuousClock.now < recheckAt {
        try? await ContinuousClock().sleep(until: recheckAt)
      }
    } else {
      status = nil
      leaseExpiry = nil
      errorKey = nil
    }
    while api.isActive && !Task.isCancelled {
      let start = ContinuousClock.now
      let read = await fetchAdmission(language: language, background: background, start: start)
      guard read != .ended, api.isActive, !Task.isCancelled else { return }
      background = true
      // A renewal that failed on the way is tried again while the terms' time still runs.
      let pause: Duration = read == .renewed ? .seconds(25) : .seconds(2)
      try? await ContinuousClock().sleep(until: max(start + pause, ContinuousClock.now + .seconds(1)))
    }
  }

  @MainActor private func fetchAdmission(
    language: String, background: Bool, start: ContinuousClock.Instant
  ) async -> AdmissionRead {
    do {
      let revision = api.credentialRevision
      async let profileRead = api.get("/api/auth/me", forceNetwork: true)
      async let termsRead = api.get("/api/v1/finance/terms/status?locale=" + language, forceNetwork: true)
      let (profile, result) = try await (profileRead, termsRead)
      try Task.checkCancellation()
      guard api.credentialRevision == revision else { return .ended }
      let context = profile["context"]
      guard api.isActive, profile["user"].id == api.userID, context["teamId"].text == api.teamID,
        context["organizationId"].text == api.organizationID, context["teamInterface"].text != "family",
        context["allowedSections"] == .null || context["allowedSections"].items.contains(.string("finance"))
      else {
        FinanceAdmissionLease.clear()
        status = nil
        leaseExpiry = nil
        errorKey = "financeNativeSummary.state.denied"
        return .ended
      }
      guard FinanceTerms.valid(result, language: language) else { throw URLError(.badServerResponse) }
      guard ContinuousClock.now < start + .seconds(30) else { throw URLError(.timedOut) }
      let nextSuperAdmin = profile["user"]["superAdmin"].yes
      let nextSessionID = profile["session"]["sessionId"].text
      superAdmin = nextSuperAdmin
      sessionID = nextSessionID
      status = result
      if result["accepted"].yes {
        leaseExpiry = start + .seconds(30)
        FinanceAdmissionLease.store(
          for: api, language: language, status: result,
          sessionID: nextSessionID, superAdmin: nextSuperAdmin, startedAt: start
        )
        return .renewed
      }
      leaseExpiry = nil
      FinanceAdmissionLease.clear()
      return .ended
    } catch {
      guard !Task.isCancelled else { return .ended }
      FinanceAdmissionLease.clear()
      let refused = [401, 403].contains((error as? ChatFailure)?.status)
      let lapsed = leaseExpiry.map { ContinuousClock.now >= $0 } ?? true
      if !background || refused || lapsed {
        status = nil
        leaseExpiry = nil
        errorKey = (error as? ChatFailure)?.status == 403
          ? "financeNativeSummary.state.denied" : "terms.loadError"
        return .ended
      }
      return .failed
    }
  }
}

/// A renewal starts five seconds before expiry. Its predecessor stays usable only within
/// the original 30 seconds. A refused, late or cancelled read never prolongs access.
struct FinanceRead<Value, Content: View>: View {
  let session: FinanceSession
  var retireOnRenewal = false
  var failureKey: ((Error) -> String)?
  /// A refusal offers the way to Team access, where the web offers it.
  var accessDoorway = false
  let load: () async throws -> Value
  @ViewBuilder let content: (Value, @escaping () -> Bool, @escaping () -> Void) -> Content
  @State private var value: Value?
  @State private var errorKey: String?
  @State private var expiry = ContinuousClock.now
  @State private var version = 0

  var body: some View {
    Group {
      if let errorKey {
        VStack(spacing: NessieSpace.s8) {
          NessieErrorState(financeCopy(errorKey), retry: refresh)
          if accessDoorway && errorKey == "financeNativeSummary.state.denied" {
            NessieButton(financeCopy("access.title")) {
              if session.active { session.open(session.settingsAddress("access")) }
            }
          }
        }
      } else if let value, current() {
        content(value, current, refresh)
      } else { NessieSpinner(financeCopy("cash.loading")) }
    }
    .task(id: version) { await run() }
    .task(id: expiry) {
      let end = expiry
      try? await ContinuousClock().sleep(until: end)
      if !Task.isCancelled && end == expiry { value = nil }
    }
  }

  private func current() -> Bool { session.active && ContinuousClock.now < expiry }

  private func refresh() {
    expiry = .now
    value = nil
    version += 1
  }

  @MainActor private func run() async {
    errorKey = nil
    while session.active && !Task.isCancelled {
      if retireOnRenewal { value = nil; expiry = .now }
      let start = ContinuousClock.now
      do {
        let next = try await load()
        try Task.checkCancellation()
        guard session.active, ContinuousClock.now < start + .seconds(30) else { throw URLError(.timedOut) }
        expiry = start + .seconds(30)
        value = next
        try await ContinuousClock().sleep(until: start + .seconds(25))
      } catch {
        guard !Task.isCancelled else { return }
        value = nil
        let statusCode = (error as? ChatFailure)?.status
        if statusCode == 401 || statusCode == 403 { FinanceAdmissionLease.clear() }
        let denied = statusCode == 403
        // Too many invoices to total is its own answer: trying again cannot help.
        let limit = (error as? ClientsFinanceProblem) == .tooMany
        let fallback = "financeNativeSummary.state." + (limit ? "tooMany" : denied ? "denied" : "unavailable")
        errorKey = failureKey?(error) ?? fallback
        return
      }
    }
  }
}

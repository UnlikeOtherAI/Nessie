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
    if active { action("navigate", address) }
  }

  func scoped(_ path: String, body: [String: Any]? = nil) async throws -> ChatValue {
    guard active else { throw CancellationError() }
    let data = try await api.get("/api/v1/finance/" + path, body == nil ? "GET" : "POST", body)
    try Task.checkCancellation()
    guard active, data["organizationId"].text == api.organizationID, data["teamId"].text == api.teamID
    else { throw URLError(.badServerResponse) }
    return data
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
    .privacySensitive()
    .accessibilityIdentifier("nessie.native.finance")
  }
}

/// A new route, team grant or visit to the foreground starts without an admitted page.
private struct FinanceAdmission: View {
  @Environment(\.nativeListColumn) private var listColumn
  let api: ChatAPI
  let route: FinanceRoute
  let action: ChatAction
  @State private var status: ChatValue?
  @State private var sessionID = ""
  @State private var superAdmin = false
  @State private var retry = 0
  @State private var errorKey: String?

  var body: some View {
    Group {
      if let errorKey {
        NessieErrorState(financeCopy(errorKey)) { retry += 1 }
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
    .onReceive(NotificationCenter.default.publisher(for: FinanceTerms.accepted)) { _ in retry += 1 }
    .task(id: retry) { await admit() }
  }

  @MainActor private func admit() async {
    status = nil
    errorKey = nil
    do {
      let profile = try await api.get("/api/auth/me")
      try Task.checkCancellation()
      let context = profile["context"]
      guard api.isActive, profile["user"].id == api.userID, context["teamId"].text == api.teamID,
        context["organizationId"].text == api.organizationID, context["teamInterface"].text != "family",
        context["allowedSections"] == .null || context["allowedSections"].items.contains(.string("finance"))
      else { errorKey = "financeNativeSummary.state.denied"; return }
      superAdmin = profile["user"]["superAdmin"].yes
      sessionID = profile["session"]["sessionId"].text
      let language = chatLocale().language.languageCode?.identifier == "cs" ? "cs" : "en"
      let result = try await api.get("/api/v1/finance/terms/status?locale=" + language)
      try Task.checkCancellation()
      guard api.isActive, FinanceTerms.valid(result, language: language) else { throw URLError(.badServerResponse) }
      status = result
    } catch {
      if !Task.isCancelled { errorKey = "terms.loadError" }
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
        let denied = (error as? ChatFailure)?.status == 403
        // Too many invoices to total is its own answer: trying again cannot help.
        let limit = (error as? ClientsFinanceProblem) == .tooMany
        let fallback = "financeNativeSummary.state." + (limit ? "tooMany" : denied ? "denied" : "unavailable")
        errorKey = failureKey?(error) ?? fallback
        return
      }
    }
  }
}

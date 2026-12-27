import NessieUI
import SwiftUI

/// Which Xero account keeps the team's books. Setup is offered inside a team that is not a family.
struct AppBooksBlock: View {
  let session: AdminSession
  let app: ChatValue

  private var connections: [ChatValue] { app["connections"].items }

  var body: some View {
    if !session.viewer.teamID.isEmpty && session.viewer.teamInterface != "family" {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        NessieSectionHeader(adminText("apps.books.title"))
        AppsProse(text: adminText("apps.books.explanation"))
        AppsProse(text: adminText("apps.books.nativeIndependent"))
        if let first = connections.first {
          AppBooksPicker(
            session: session, app: app, choice: AppBooksChoice(firstID: first.id, query: session.query)
          )
          .id([session.viewer.teamID, session.route.path])
        } else {
          NessieNotice(adminText("apps.books.connectFirst")).nessiePageMargin()
          if app["availableForNewConnections"].appsBool != false {
            AppsAction(title: adminText("apps.app.connect")) {
              session.open(AppsCard.path(app, tab: "connect"))
            }
          }
        }
      }
    }
  }
}

private struct AppBooksPicker: View {
  let session: AdminSession
  let app: ChatValue
  @State var choice: AppBooksChoice

  private var connections: [ChatValue] { app["connections"].items }
  private func homonym(_ name: String) -> Bool {
    connections.filter { $0["displayName"].text == name }.count > 1
  }

  var body: some View {
    let connection = choice.connection(in: connections)
    let title = adminText("apps.books.connection")
    NessieFormField(title, error: connection == nil ? AppBooksCopy.message("connectionMissing") : nil) {
      NessieSelect(
        connection == nil ? adminText("apps.app.unavailable") : title,
        selection: Binding<String?>(
          get: { connection?.id },
          set: { if let id = $0 { choice = AppBooksChoice(firstID: id) } }),
        options: connections.map { row in
          let name = row["displayName"].text
          return NessieOption(row.id, homonym(name) ? "\(name) · \(row.id)" : name)
        }, hasError: connection == nil)
    }
    .nessiePageMargin()
    if let connection {
      AppBooksConnection(
        session: session, app: app, connectionID: connection.id,
        connectionLabel: connection["displayName"].text,
        disambiguate: homonym(connection["displayName"].text), proposalID: choice.proposalID
      )
      .id(connection.id)
    } else {
      AppsAction(title: adminText("apps.books.openAccounts")) {
        session.open(AppsCard.path(app, tab: "accounts"))
      }
    }
  }
}

/// The words and places shared by the books setup and its requests.
enum AppBooksCopy {
  static func path(_ connectionID: String) -> String {
    "/api/v1/finance/books/connections/\(adminSegment(connectionID))"
  }

  static func reason(_ code: String) -> String {
    switch code {
    case "FINANCE_BOOKS_POLICY_VIEW_DENIED": return "viewDenied"
    case "FINANCE_BOOKS_POLICY_ADMIN_DENIED": return "adminDenied"
    case "FINANCE_BOOKS_AUTHORITY_DENIED", "FINANCE_BOOKS_AUTHORITY_NOT_FOUND": return "authorityDenied"
    case "FINANCE_BOOKS_AUTHORITY_UNAVAILABLE": return "authorityUnavailable"
    case "FINANCE_BOOKS_CONNECTION_MISSING": return "connectionMissing"
    case "FINANCE_BOOKS_CONNECTION_INACTIVE": return "connectionInactive"
    case "FINANCE_BOOKS_PROVIDER_UNSUPPORTED": return "providerUnsupported"
    case "FINANCE_BOOKS_BOOKS_MISSING": return "booksMissing"
    case "FINANCE_BOOKS_CREDENTIAL_MISSING": return "credentialMissing"
    case "FINANCE_BOOKS_CREDENTIAL_REJECTED": return "credentialRejected"
    case "FINANCE_BOOKS_PROVIDER_DENIED": return "providerDenied"
    case "FINANCE_BOOKS_BOOKS_NOT_AUTHORIZED": return "booksNotAuthorized"
    case "FINANCE_BOOKS_SOURCE_UNPROVEN": return "sourceUnproven"
    case "FINANCE_BOOKS_BOOKS_CLAIMED": return "booksClaimed"
    case "FINANCE_BOOKS_PREPARATION_EXPIRED": return "preparationExpired"
    case "FINANCE_BOOKS_BINDING_CHANGED", "FINANCE_BOOKS_GENERATION_CONFLICT",
      "FINANCE_BOOKS_ALREADY_CONFIGURED", "FINANCE_BOOKS_PREPARATION_USED", "FINANCE_BOOKS_KEY_CONFLICT":
      return "bindingChanged"
    default: return "unavailable"
    }
  }

  static func message(_ reason: String) -> String { adminText("apps.books.errors.\(reason)") }

  static func message(_ error: Error) -> String {
    message(reason((error as? ChatFailure)?.code ?? ""))
  }

  static func needsAccount(_ reason: String) -> Bool {
    [
      "connectionMissing", "connectionInactive", "booksMissing", "credentialMissing", "credentialRejected",
      "providerDenied", "booksNotAuthorized",
    ].contains(reason)
  }

  static func active(_ setup: ChatValue) -> Bool {
    !setup["binding"].appsMissing && setup["binding"]["retiredAt"].text.isEmpty
  }
}

/// The team, books and account a declaration is about, with their identifiers on request.
struct AppBooksSource: View {
  let teamName: String
  let setup: ChatValue
  let connectionLabel: String
  @State var identifiersOpen: Bool

  private var fields: [(label: String, value: String, id: String)] {
    let stored = setup["connection"]["label"].text
    return [
      (adminText("apps.books.team"), teamName, setup["teamId"].text),
      (adminText("apps.books.xeroBooks"), setup["books"]["name"].text, setup["books"].id),
      (
        adminText("apps.books.connection"),
        stored == connectionLabel ? connectionLabel : "\(stored) · \(connectionLabel)",
        setup["connection"].id
      ),
    ]
  }

  var body: some View {
    NessieSection {
      ForEach(fields, id: \.label) { field in
        NessieValueRow(field.label, value: field.value)
        if identifiersOpen { NessieValueRow(field.label, value: field.id, isMonospaced: true) }
      }
      NessieSwitchRow(adminText("apps.books.identifiers"), isOn: $identifiersOpen)
    }
  }
}

/// One account's books: what is configured, and the steps that change it.
struct AppBooksConnection: View {
  let session: AdminSession
  let app: ChatValue
  let connectionID: String
  let connectionLabel: String
  let disambiguate: Bool
  let proposalID: String?

  @State private var setup: ChatValue?
  @State private var reason: String?
  @State private var turn = 0
  @State private var preparation: ChatValue?
  @State private var declaring = false
  @State private var retiring = false
  @State private var busy = false
  @Environment(\.scenePhase) private var scenePhase

  private var path: String { AppBooksCopy.path(connectionID) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      LoadStandIn()
      if let reason {
        failed(reason)
      } else if let setup {
        status(setup)
      } else {
        NessieSpinner(adminText("apps.books.checking"))
      }
    }
    .task(id: turn) { await load() }
    .onChange(of: scenePhase) { _, phase in
      // A checked declaration does not outlive the person looking at it.
      if phase == .background {
        declaring = false
        retiring = false
        preparation = nil
        setup = nil
        turn += 1
      }
    }
    .nessieSheet(adminText("apps.books.review"), isPresented: $declaring, size: .large) {
      if let preparation, declaring {
        AppBooksDeclaration(
          teamName: session.viewer.teamName, preparation: preparation, connectionLabel: connectionLabel,
          disambiguate: disambiguate, busy: busy, onCancel: { declaring = false }, onSave: configure)
      }
    }
    .nessieSheet(adminText("apps.books.retireTitle"), isPresented: $retiring, size: .large) {
      if let setup, retiring {
        AppBooksRetire(
          teamName: session.viewer.teamName, setup: setup, connectionLabel: connectionLabel,
          disambiguate: disambiguate, busy: busy, onCancel: { retiring = false }, onRetire: retire)
      }
    }
  }

  private func load() async {
    reason = nil
    do {
      let next = try await session.get(path)
      if Task.isCancelled { return }
      let current = next["organizationId"].text == session.viewer.organizationID
        && next["teamId"].text == session.viewer.teamID && next["connection"].id == connectionID
      if current { setup = next } else { reason = "bindingChanged" }
    } catch is CancellationError {
      return
    } catch {
      reason = AppBooksCopy.reason((error as? ChatFailure)?.code ?? "")
    }
  }

  private func reload() {
    declaring = false
    retiring = false
    preparation = nil
    setup = nil
    turn += 1
  }

  private func perform(_ work: @escaping () async throws -> Void) {
    guard !busy else { return }
    busy = true
    Task {
      do {
        try await work()
      } catch is CancellationError {
        busy = false
        return
      } catch {
        declaring = false
        retiring = false
        reason = AppBooksCopy.reason((error as? ChatFailure)?.code ?? "")
      }
      busy = false
    }
  }

  private func prepare() {
    perform {
      preparation = try await session.post("\(path)/prepare")
      declaring = true
    }
  }

  private func configure() {
    guard let preparation else { return }
    let generation = preparation["setup"]["binding"]["generationId"].appsText
    let body: [String: Any] = [
      "contractVersion": 1, "key": UUID().uuidString.lowercased(),
      "preparationId": preparation["preparationId"].text,
      "expectedGenerationId": generation.map { $0 as Any } ?? NSNull(), "exclusiveSalesOwnership": true,
    ]
    perform {
      try await session.put(path, body)
      reload()
    }
  }

  private func retire() {
    let generation = setup?["binding"]["generationId"].text ?? ""
    perform {
      try await session.post("\(path)/retire", ["contractVersion": 1, "generationId": generation])
      reload()
    }
  }

  @ViewBuilder private func failed(_ reason: String) -> some View {
    NessieNotice(AppBooksCopy.message(reason), tone: .danger).nessiePageMargin()
    if reason == "viewDenied" || reason == "adminDenied" { accessRules }
    if AppBooksCopy.needsAccount(reason) {
      AppsAction(title: adminText("apps.books.openAccounts")) {
        session.open(AppsCard.path(app, tab: "accounts"))
      }
    }
    AppsAction(title: adminText("apps.books.checkAgain"), action: reload)
  }

  private var accessRules: some View {
    AppsAction(title: adminText("apps.books.accessRules")) { session.open("/admin/advanced/access-rules") }
  }

  @ViewBuilder private func status(_ setup: ChatValue) -> some View {
    AppBooksSource(
      teamName: session.viewer.teamName, setup: setup, connectionLabel: connectionLabel,
      identifiersOpen: disambiguate)
    NessieNotice(
      AppBooksCopy.active(setup)
        ? adminText("apps.books.configured")
        : setup["binding"].appsMissing
          ? adminText("apps.books.notConfigured") : adminText("apps.books.retired")
    )
    .nessiePageMargin()
    AppsProse(text: adminText("apps.books.noFinancialReads"))
    if !setup["canAdmin"].yes {
      NessieNotice(adminText("apps.books.errors.adminDenied"), tone: .warning).nessiePageMargin()
      accessRules
    } else {
      if AppBooksCopy.active(setup) {
        AppsAction(title: adminText("apps.books.retire"), destructive: true, disabled: busy) { retiring = true }
      } else {
        AppsAction(
          title: adminText("apps.books.review"), variant: .primary, loading: busy, action: prepare)
      }
      AppBooksRequests(
        session: session, connectionID: connectionID, connectionLabel: connectionLabel,
        disambiguate: disambiguate, setup: setup, proposalID: proposalID, onChanged: reload)
    }
  }
}

/// The exclusive-ownership declaration: ticked, then confirmed once more.
struct AppBooksDeclaration: View {
  let teamName: String
  let preparation: ChatValue
  let connectionLabel: String
  let disambiguate: Bool
  let busy: Bool
  let onCancel: () -> Void
  let onSave: () -> Void

  @State private var checked = false
  @State private var confirming = false
  @State private var expired = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if confirming { NessieSectionHeader(adminText("apps.books.confirmTitle")) }
      AppBooksSource(
        teamName: teamName, setup: preparation["setup"], connectionLabel: connectionLabel,
        identifiersOpen: disambiguate)
      if expired {
        NessieNotice(adminText("apps.books.errors.preparationExpired"), tone: .warning).nessiePageMargin()
        AppsAction(title: adminText("apps.books.checkAgain"), action: onCancel)
      } else {
        AppsProse(text: adminText("apps.books.exclusive"))
        if confirming {
          NessieNotice(adminText("apps.books.declaration"), tone: .warning).nessiePageMargin()
        } else {
          NessieSection {
            NessieChoiceRow(
              adminText("apps.books.declaration"), kind: .multiple, isSelected: checked
            ) { checked.toggle() }
          }
        }
        AppsAction(
          title: confirming ? adminText("apps.books.confirmOwnership") : adminText("apps.books.save"),
          variant: .primary, disabled: !checked || busy, loading: busy
        ) {
          if let expiry = AppsText.parsed(preparation["expiresAt"].text), expiry <= Date() {
            expired = true
          } else if confirming {
            onSave()
          } else {
            confirming = true
          }
        }
        AppsAction(title: adminText("apps.books.cancel"), disabled: busy) {
          if confirming { confirming = false } else { onCancel() }
        }
      }
    }
  }
}

/// Retiring the books map, with what it is retiring in front of the person.
struct AppBooksRetire: View {
  let teamName: String
  let setup: ChatValue
  let connectionLabel: String
  let disambiguate: Bool
  let busy: Bool
  let onCancel: () -> Void
  let onRetire: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AppBooksSource(
        teamName: teamName, setup: setup, connectionLabel: connectionLabel, identifiersOpen: disambiguate)
      NessieNotice(
        adminText("apps.books.retireBody", ["books": setup["books"]["name"].text, "team": teamName]),
        tone: .warning
      )
      .nessiePageMargin()
      AppsAction(
        title: adminText("apps.books.retire"), destructive: true, disabled: busy, loading: busy,
        action: onRetire)
      AppsAction(title: adminText("apps.books.cancel"), disabled: busy, action: onCancel)
    }
  }
}

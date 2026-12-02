import SwiftUI

/// The app setup card an agent posts when it needs an app connected (`metadata.appSetupCard`).
/// The message holds only a request id; the viewer-scoped presenter at
/// `/api/agent-app-connection-requests/:id` says what can be pressed. A sign-in is always started by the
/// server and opened in the system browser, never inside the card or a web view; the card reads the request
/// again when the person comes back. A key is typed into a masked field and goes only to the sealed store.
/// An app at the person's own address asks for it first, and an app that needs the person's own OAuth client asks
/// for its id and secret here; the server checks every value again.
struct NativeAppSetupCard: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.scenePhase) private var scenePhase
  let api: ChatAPI
  let message: ChatValue
  let navigate: (String) -> Void
  let openInWeb: (() -> Void)?
  @State private var card: ChatValue = .null
  @State private var busy: String?
  @State private var problem: String?
  @State private var signInOpened = false
  @State private var showOthers = false
  /// Where an OAuth app at the person's own address signs in, asked when its Connect is pressed.
  @State private var signInFieldsFor: String?
  @State private var fieldValues: [String: String] = [:]
  /// The server's refusal of the last details, by field.
  @State private var refused: [String: String]?

  private static let attention: Set<String> = ["failed", "awaiting_grant", "awaiting_scope_upgrade"]
  /// The Odoo guide the web card shows above its address and key.
  private static let odooCatalogID = "b0c7e6d2-7e2a-4f1a-9c3e-000000000005"
  private var requestID: String { message["metadata"]["appSetupCard"]["card"]["requestId"].text }
  private var path: String { "/api/agent-app-connection-requests/" + requestID }
  private var status: String { card["status"].text }
  private var action: String { card["action"].text }
  private var candidates: [ChatValue] { card["candidates"].items }
  private var selected: ChatValue? {
    candidates.first { $0["catalogEntryId"].text == card["selectedCatalogEntryId"].text } ?? candidates.first
  }
  private var selectedFields: [ChatValue] { selected?["connectionFields"].items ?? [] }
  private var selectedName: String { selected?["displayName"].text ?? "" }
  private var lead: ChatValue? {
    candidates.first { $0["catalogEntryId"].text == card["selectedCatalogEntryId"].text }
      ?? candidates.first { $0["trust"].text == "made" } ?? candidates.first
  }
  private var shown: [ChatValue] {
    showOthers ? candidates : lead.map { [$0] } ?? []
  }

  private var statusLabel: String {
    switch status {
    case "awaiting_grant": L("Needs permission")
    case "awaiting_scope_upgrade": L("Needs a wider scope")
    case "cancelled": L("Cancelled")
    case "connecting": L("Signing in")
    case "expired": L("Expired")
    case "failed": L("Could not connect")
    case "needs_secret": L("Needs an API key")
    case "needs_client": L("Needs your API app")
    case "ready": L("Connected")
    case "selecting_resources": L("Choose what to connect")
    case "superseded": L("Replaced by a newer request")
    default: L("Ready to connect")
    }
  }

  private var detail: String? {
    if !card["detail"].text.isEmpty { return card["detail"].text }
    let app = selectedName
    switch status {
    case "offered": return nil
    case "expired": return L("This connection request expired before an app was selected.")
    case "needs_secret":
      return String(
        format: selectedFields.isEmpty
          ? L("%@ needs an API key. Enter it below; Nessie checks it before saving.")
          : L("%@ needs its address and an API key. Enter them below; Nessie checks them before saving."),
        app)
    case "failed": return failure(app) ?? L("The connection did not finish.")
    case "ready": return String(format: L("%@ can now use the approved app access."), card["agent"]["name"].text)
    case "needs_client":
      return String(
        format: card["serviceAccount"].yes
          ? L("Create a service account in %@ for Nessie, then paste its client ID and secret here. Nessie signs in with it by itself; no sign-in window opens.")
          : L("Create a web app in %@’s developer portal with the redirect URI below, then paste its client ID and secret here."),
        app)
    default: return L("This connection request is being updated.")
    }
  }

  private func failure(_ app: String) -> String? {
    let sentence: String
    switch card["failureCode"].text {
    case "oauth_invalid_client": sentence = L("%@ did not accept that client ID and secret.")
    case "oauth_redirect_mismatch":
      sentence = L("The redirect URI in your %@ app does not match. Copy the one below into it, then try again.")
    case "oauth_access_denied": sentence = L("The connection was cancelled in %@.")
    case "oauth_no_organisation": sentence = L("No organisation was chosen in %@.")
    case "oauth_probe_failed":
      sentence = L("Sign-in finished, but %@ could not verify the connection. Check the account and try again.")
    default: return nil
    }
    return String(format: sentence, app)
  }

  // MARK: Actions

  @MainActor private func load() async {
    guard UUID(uuidString: requestID) != nil else {
      problem = L("App connection details are unavailable.")
      return
    }
    do {
      card = try await api.get(path)
      problem = nil
    } catch { problem = L("App connection details are unavailable.") }
  }

  /// `fields` and `app` name the connection details a step sends, so a refusal lands beside the right inputs.
  private func post(_ step: String, _ body: [String: Any], fields: [ChatValue] = [], app: String = "") {
    guard busy == nil else { return }
    busy = step
    problem = nil
    refused = nil
    Task {
      defer { busy = nil }
      do {
        let result = try await api.get(path + "/" + step, "POST", body)
        signInFieldsFor = nil
        if result["status"].text == "authorize" {
          if await NativeCardLinks.openSystemBrowser(result["authorizationUrl"].text) { signInOpened = true } else {
            problem = L("Could not open your browser. Try again.")
          }
        }
        await load()
      } catch {
        if let details = NativeConnectionFields.refusals(error, fields: fields, app: app) {
          refused = details
        } else {
          problem = error.localizedDescription
        }
        await load()
      }
    }
  }

  private func connect(_ candidate: ChatValue) {
    if let target = NativeCardLinks.appPath(candidate["integrationPath"].text), !target.isEmpty {
      navigate(target)
      return
    }
    // A sign-in or a server at the person's own address needs to know where first.
    if action == "begin", !candidate["connectionFields"].items.isEmpty,
      candidate["authMethod"].text == "oauth2" || candidate["fieldsBeforeConnect"].yes
    {
      refused = nil
      signInFieldsFor = candidate["catalogEntryId"].text
      return
    }
    post("begin", ["catalogEntryId": candidate["catalogEntryId"].text])
  }

  private func begin(_ candidate: ChatValue, with details: [String: String]) {
    post(
      "begin", ["catalogEntryId": candidate["catalogEntryId"].text, "connectionFields": details],
      fields: candidate["connectionFields"].items, app: candidate["displayName"].text)
  }

  // MARK: Drawing

  var body: some View {
    NativeCardPanel {
      if card == .null, problem == nil { ProgressView() }
      if card != .null { cardBody }
      if let problem {
        NativeCardProblem(message: problem, retry: { Task { await load() } }, openInWeb: openInWeb)
      }
    }
    .task(id: requestID) { await load() }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active, card != .null { Task { await load() } }
    }
  }

  @ViewBuilder private var cardBody: some View {
    HStack(alignment: .firstTextBaseline) {
      VStack(alignment: .leading, spacing: 2) {
        Text(card["recovery"] == .null ? L("Connect an app") : L("Recover app access")).font(.headline)
        Text(String(format: L("For %1$@ · %2$@"), card["agent"]["name"].text,
          card["scope"]["label"].text.isEmpty ? L("No scope selected") : card["scope"]["label"].text))
          .font(.caption).foregroundStyle(palette.textMuted)
      }
      Spacer()
      NativeCardStatus(text: statusLabel, warning: Self.attention.contains(status))
    }
    if let detail { Text(detail).font(.subheadline) }
    // A mismatch is fixed before trying again, so its value sits above the app's Try again.
    if status != "needs_client", card["failureCode"].text == "oauth_redirect_mismatch",
      !card["redirectUri"].text.isEmpty
    {
      NativeRedirectURI(value: card["redirectUri"].text)
    }
    ForEach(Array(shown.enumerated()), id: \.offset) { _, candidate in candidateRow(candidate) }
    if candidates.count > 1, !showOthers {
      Button(L("Third-party apps that might help us get there")) { showOthers = true }.font(.caption)
    }
    if let target = candidates.first(where: { $0["catalogEntryId"].text == signInFieldsFor }), action == "begin" {
      NativeAppSignInFields(
        app: target["displayName"].text, fields: target["connectionFields"].items, values: $fieldValues,
        refused: refused, busy: busy != nil
      ) { begin(target, with: $0) }
    }
    if status == "selecting_resources" { resources }
    if status == "needs_client" { clientForm }
    if status == "needs_secret" { keyForm }
    if action == "resume" {
      NativeCardButton(
        title: busy == "resume" ? L("Resuming…") : L("Resume and catch up"), prominent: true,
        disabled: busy != nil
      ) { post("resume", [:]) }
    }
    if status == "awaiting_grant" { NativeCardButton(title: L("Manage app access")) { navigate("/admin/apps") } }
    if signInOpened, status == "connecting" {
      Text(L("Finish signing in in your browser, then come back here.")).font(.caption)
    }
  }

  private func candidateRow(_ candidate: ChatValue) -> some View {
    let trust = candidate["trust"].text
    let canBegin = action == "begin" || action == "reconnect"
    return VStack(alignment: .leading, spacing: 4) {
      Text(candidate["displayName"].text).font(.subheadline.weight(.semibold))
      Text(candidate["shortDescription"].text).font(.caption).foregroundStyle(palette.textMuted)
      Text(trustLabel(trust, builtIn: !candidate["integrationPath"].text.isEmpty)).font(.caption.weight(.semibold))
      if trust == "notReviewed" {
        Text(L("Nessie hasn’t checked this app. Connect it only if you trust who made it."))
          .font(.caption).foregroundStyle(palette.textMuted)
      }
      Text(candidate["authMethod"].text == "oauth2" ? L("Sign-in required")
        : candidate["authMethod"].text == "none" ? L("No sign-in required") : L("API key required"))
        .font(.caption).foregroundStyle(palette.textMuted)
      if canBegin {
        let name = candidate["displayName"].text
        NativeCardButton(
          title: busy == "begin" ? L("Starting sign-in…")
            : !card["failureCode"].text.isEmpty ? L("Try again")
            : String(format: action == "reconnect" ? L("Reconnect %@") : L("Connect %@"), name),
          prominent: true, disabled: busy != nil || trust == "blocked"
        ) { connect(candidate) }
      }
    }
    .padding(10).frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 10))
  }

  private func trustLabel(_ trust: String, builtIn: Bool) -> String {
    switch trust {
    case "reviewed": L("Reviewed by Nessie")
    case "made": builtIn ? L("Built into Nessie") : L("Made by Nessie")
    case "blocked": L("Blocked")
    default: L("Not reviewed")
    }
  }

  @ViewBuilder private var resources: some View {
    Text(String(format: L("Choose which organisation %@ should work in."), card["agent"]["name"].text))
      .font(.subheadline)
    ForEach(Array(card["resources"].items.enumerated()), id: \.offset) { _, resource in
      NativeCardButton(title: resource["label"].text, disabled: busy != nil) {
        post("resource", ["resourceId": resource["id"].text])
      }
    }
  }

  /// The person's own OAuth client: where to register Nessie's address, then the client id and secret.
  private var clientForm: some View {
    VStack(alignment: .leading, spacing: 8) {
      if !card["serviceAccount"].yes, !card["redirectUri"].text.isEmpty {
        NativeRedirectURI(value: card["redirectUri"].text)
      }
      NativeAppClientForm(
        app: selectedName, agent: card["agent"]["name"].text, fields: selectedFields, initial: fieldValues,
        refused: refused, busy: busy != nil
      ) { id, secret, details in
        var body: [String: Any] = ["clientId": id, "clientSecret": secret]
        if !selectedFields.isEmpty { body["connectionFields"] = details }
        post("client", body, fields: selectedFields, app: selectedName)
      }
    }
  }

  @ViewBuilder private var keyForm: some View {
    if selected?["catalogEntryId"].text == Self.odooCatalogID {
      Text(L("Use Odoo 19 or later with external API access. Odoo Online needs the Custom plan. Enter your Odoo website address and an API key from your Odoo account. Add the database name only if your server needs it. Odoo API keys expire, so reconnect with a new key when Odoo rejects the old one. Keep the key out of conversations."))
        .font(.caption)
      if let guide = URL(string: "https://nessie.works/docs/mcp#odoo") {
        Link(L("Read the full guide"), destination: guide).font(.caption)
      }
    }
    NativeAppKeyForm(
      app: selectedName, fields: selectedFields,
      initial: selected?["fieldsBeforeConnect"].yes == true ? fieldValues : [:], refused: refused,
      busy: busy != nil
    ) { secret, details in
      var body: [String: Any] = ["secret": secret]
      if !selectedFields.isEmpty { body["connectionFields"] = details }
      post("secret", body, fields: selectedFields, app: selectedName)
    }
  }
}

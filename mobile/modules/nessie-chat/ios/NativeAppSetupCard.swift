import SwiftUI

/// The app setup card an agent posts when it needs an app connected (`metadata.appSetupCard`).
/// The message holds only a request id; the viewer-scoped presenter at
/// `/api/agent-app-connection-requests/:id` says what can be pressed. A sign-in is always started by the
/// server and opened in the system browser, never inside the card or a web view; the card reads the request
/// again when the person comes back. A key is typed into a masked field and goes only to the sealed store.
/// Apps that ask for an address, or for the person's own API client, continue on the web.
struct NativeAppSetupCard: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.chatCardRevisions) private var revisions
  @Environment(\.scenePhase) private var scenePhase
  let api: ChatAPI
  let message: ChatValue
  let navigate: (String) -> Void
  let openInWeb: (() -> Void)?
  @State private var card: ChatValue = .null
  @State private var busy: String?
  @State private var problem: String?
  @State private var key = ""
  @State private var signInOpened = false
  @State private var showOthers = false

  private static let attention: Set<String> = ["failed", "awaiting_grant", "awaiting_scope_upgrade"]
  private var requestID: String { message["metadata"]["appSetupCard"]["card"]["requestId"].text }
  private var path: String { "/api/agent-app-connection-requests/" + requestID }
  private var status: String { card["status"].text }
  private var action: String { card["action"].text }
  private var candidates: [ChatValue] { card["candidates"].items }
  private var selected: ChatValue? {
    candidates.first { $0["catalogEntryId"].text == card["selectedCatalogEntryId"].text } ?? candidates.first
  }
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
    let app = selected?["displayName"].text ?? ""
    switch status {
    case "offered": return nil
    case "expired": return L("This connection request expired before an app was selected.")
    case "needs_secret":
      return String(format: L("%@ needs an API key. Enter it below; Nessie checks it before saving."), app)
    case "failed": return failure(app) ?? L("The connection did not finish.")
    case "ready": return String(format: L("%@ can now use the approved app access."), card["agent"]["name"].text)
    case "needs_client": return nil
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

  /// Anything the card cannot ask for itself continues on the web: addresses, the person's own client.
  private var needsWeb: Bool {
    status == "needs_client" || (status == "needs_secret" && !(selected?["connectionFields"].items.isEmpty ?? true))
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

  private func post(_ step: String, _ body: [String: Any]) {
    guard busy == nil else { return }
    busy = step
    problem = nil
    Task {
      defer { busy = nil }
      do {
        let result = try await api.get(path + "/" + step, "POST", body)
        key = ""
        if result["status"].text == "authorize" {
          if await NativeCardLinks.openSystemBrowser(result["authorizationUrl"].text) { signInOpened = true } else {
            problem = L("Could not open your browser. Try again.")
          }
        }
        await load()
      } catch {
        problem = error.localizedDescription
        await load()
      }
    }
  }

  private func connect(_ candidate: ChatValue) {
    if let target = NativeCardLinks.appPath(candidate["integrationPath"].text), !target.isEmpty {
      navigate(target)
      return
    }
    if !candidate["connectionFields"].items.isEmpty {
      openInWeb?()
      return
    }
    post("begin", ["catalogEntryId": candidate["catalogEntryId"].text])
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
    .task(id: requestID + "/" + revisions.revision(requestID)) { await load() }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active, card != .null { Task { await load() } }
    }
    .onDisappear { key = "" }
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
    if card["failureCode"].text == "oauth_redirect_mismatch", !card["redirectUri"].text.isEmpty {
      Text(card["redirectUri"].text).font(.caption.monospaced()).textSelection(.enabled)
    }
    ForEach(Array(shown.enumerated()), id: \.offset) { _, candidate in candidateRow(candidate) }
    if candidates.count > 1, !showOthers {
      Button(L("Third-party apps that might help us get there")) { showOthers = true }.font(.caption)
    }
    if status == "selecting_resources" { resources }
    if status == "needs_secret", !needsWeb { keyForm }
    if needsWeb { NativeCardHandoff(openInWeb: openInWeb) }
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
    case "made": if builtIn { L("Built into Nessie") } else { L("Made by Nessie") }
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

  private var keyForm: some View {
    VStack(alignment: .leading, spacing: 6) {
      SecureField(L("API key"), text: $key).textFieldStyle(.roundedBorder)
        .autocorrectionDisabled().textInputAutocapitalization(.never)
      NativeCardButton(
        title: L("Save and verify key"), prominent: true,
        disabled: busy != nil || key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      ) { post("secret", ["secret": key]) }
    }
  }
}

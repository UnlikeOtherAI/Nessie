import NessieUI
import SwiftUI

/// The app setup card an agent posts when it needs an app connected (`metadata.appSetupCard`).
/// The message holds only a request id; the viewer-scoped presenter at
/// `/api/v1/integrations/agent-app-connection-requests/:id` says what can be pressed. A sign-in is always started by the
/// server and opened in the system browser, never inside the card or a web view; the card reads the request
/// again when the person comes back. A key is typed into a masked field and goes only to the sealed store.
/// An app at the person's own address asks for it first, and an app that needs the person's own OAuth client asks
/// for its id and secret here; the server checks every value again.
struct NativeAppSetupCard: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.chatCardRevisions) private var revisions
  @Environment(\.scenePhase) private var scenePhase
  let api: ChatAPI
  let message: ChatValue
  let navigate: (String) -> Void
  @State private var card: ChatValue = .null
  @State private var activeRead: UUID?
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
  private var path: String { "/api/v1/integrations/agent-app-connection-requests/" + requestID }
  private var status: String { card["status"].text }
  private var action: String { card["action"].text }
  private var candidates: [ChatValue] { card["candidates"].items }
  private var selected: ChatValue? {
    candidates.first { $0["catalogEntryId"].text == card["selectedCatalogEntryId"].text } ?? candidates.first
  }
  private var selectedFields: [ChatValue] { selected?["connectionFields"].items ?? [] }
  private var selectedName: String { selected?["displayName"].text ?? "" }
  private var words: NativeAppSetupCardWords { NativeAppSetupCardWords(card: card, selected: selected) }
  private var lead: ChatValue? {
    candidates.first { $0["catalogEntryId"].text == card["selectedCatalogEntryId"].text }
      ?? candidates.first { $0["trust"].text == "made" } ?? candidates.first
  }
  private var shown: [ChatValue] {
    showOthers ? candidates : lead.map { [$0] } ?? []
  }

  // MARK: Actions

  @MainActor private func load(actionProblem: String? = nil) async {
    // A revision or a return from the browser can race the read after a write.
    let read = UUID()
    activeRead = read
    problem = nil
    defer { if activeRead == read { activeRead = nil } }
    guard UUID(uuidString: requestID) != nil else {
      card = .null
      problem = L("App connection details are unavailable.")
      return
    }
    do {
      let previousStatus = status
      let previousAction = action
      let updated = try await api.get(path, forceNetwork: true)
      guard activeRead == read else { return }
      card = updated
      if (status == previousStatus && action == previousAction) || status == "connecting" {
        problem = actionProblem
      }
    } catch {
      guard activeRead == read else { return }
      card = .null
      problem = L("App connection details are unavailable.")
    }
  }

  /// `fields` and `app` name the connection details a step sends, so a refusal lands beside the right inputs.
  private func post(_ step: String, _ body: [String: Any], fields: [ChatValue] = [], app: String = "") {
    guard busy == nil, activeRead == nil else { return }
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
        await load(actionProblem: problem)
      } catch {
        if let details = NativeConnectionFields.refusals(error, fields: fields, app: app) {
          refused = details
        } else {
          problem = card["recovery"] == .null
            ? L("The connection did not finish. Open Apps to review the available connection.")
            : L("The action did not finish. Your routines remain paused; check the connection and try again.")
        }
        await load(actionProblem: problem)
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
      candidate["authMethod"].text == "oauth2" || candidate["fieldsBeforeConnect"].yes {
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
      if card != .null { cardBody.disabled(activeRead != nil) }
      if let problem {
        NativeCardProblem(message: problem, retry: { Task { await load() } })
      }
    }
    .task(id: requestID + "/" + revisions.revision(requestID)) { await load() }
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
      NativeCardStatus(text: words.statusLabel, warning: Self.attention.contains(status))
    }
    if let detail = words.detail { Text(detail).font(.subheadline) }
    if let recovery = words.recoveryLine { Text(recovery).font(.subheadline).foregroundStyle(palette.textMuted) }
    if let failure = words.failure(selectedName) {
      Text(failure).font(.subheadline).foregroundStyle(palette.danger)
    }
    // A mismatch is fixed before trying again, so its value sits above the app's Try again.
    if status != "needs_client", card["failureCode"].text == "oauth_redirect_mismatch",
      !card["redirectUri"].text.isEmpty {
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
    if status == "failed", !card["failureCode"].text.isEmpty, words.failure(selectedName) == nil {
      DisclosureGroup(L("Connection details")) { Text(card["failureCode"].text).font(.caption) }.font(.caption)
    }
  }

  private func candidateRow(_ candidate: ChatValue) -> some View {
    let trust = candidate["trust"].text
    let canBegin = action == "begin" || action == "reconnect"
    return VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 8) {
        AppCandidateIcon(api: api, name: candidate["displayName"].text, path: candidate["iconUrl"].text)
        Text(candidate["displayName"].text).font(.subheadline.weight(.semibold))
      }
      Text(candidate["shortDescription"].text).font(.caption).foregroundStyle(palette.textMuted)
      Text(words.trustLabel(trust, builtIn: !candidate["integrationPath"].text.isEmpty))
        .font(.caption.weight(.semibold))
      if trust == "notReviewed" {
        Text(L("Nessie hasn’t checked this app. Connect it only if you trust who made it."))
          .font(.caption).foregroundStyle(palette.textMuted)
      }
      Text(words.authLine(candidate)).font(.caption).foregroundStyle(palette.textMuted)
      if canBegin {
        let name = candidate["displayName"].text
        NativeCardButton(
          title: busy == "begin" ? L("Starting sign-in…")
            : !card["failureCode"].text.isEmpty ? L("Try again")
            : String(format: action == "reconnect" ? L("Reconnect %@") : L("Connect %@"), name),
          prominent: true, disabled: busy != nil || trust == "blocked"
        ) { connect(candidate) }
        if !candidate["integrationPath"].text.isEmpty {
          Text(L("Opens its page in Nessie, where you connect it."))
            .font(.caption).foregroundStyle(palette.textMuted)
        }
      }
    }
    .padding(10).frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 10))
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
      Text(L("Connect to Odoo with an API key"))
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

/// The app's mark, served by Nessie and read with the session, or its initials when it has none.
private struct AppCandidateIcon: View {
  let api: ChatAPI
  let name: String
  let path: String
  @State private var picture: UIImage?

  var body: some View {
    NessieAvatar(name: name, image: picture.map { Image(uiImage: $0) }, size: .lg, shape: .tile)
      .accessibilityHidden(true)
      .task(id: path) {
        picture = path.isEmpty ? nil : await ChatAvatarStore.shared.image(api, paths: [path])
      }
  }
}

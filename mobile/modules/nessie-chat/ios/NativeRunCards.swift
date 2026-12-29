import AuthenticationServices
import SwiftUI

/// Continue (`metadata.runStop`) and Restart (`metadata.runRestart`) under a run's stop notice.
/// Both are one press on `POST /api/v1/agents/runs/:runId/{continue|restart}`; the API says why it refuses.
struct NativeRunActionCard: View {
  enum Kind { case continueRun, restartRun }
  let api: ChatAPI
  let message: ChatValue
  let kind: Kind
  let changed: () -> Void
  @State private var busy = false
  @State private var done = false
  @State private var problem: String?

  private var runID: String? {
    let metadata = message["metadata"]
    let run = kind == .continueRun ? metadata["runStop"] : metadata["runRestart"]
    if kind == .continueRun, !(run["continuable"].yes && !run["checkpointId"].text.isEmpty) { return nil }
    if kind == .restartRun, !run["restartable"].yes { return nil }
    let id = run["runId"].text
    return id.range(of: #"^[A-Za-z0-9_-]{1,100}$"#, options: .regularExpression) == nil ? nil : id
  }

  private var title: String { kind == .continueRun ? L("Continue") : L("Restart") }
  private var progress: String { kind == .continueRun ? L("Continuing…") : L("Restarting…") }

  private func press(_ run: String) {
    guard !busy, !done else { return }
    busy = true
    problem = nil
    Task {
      defer { busy = false }
      do {
        try await api.get("/api/v1/agents/runs/" + run + (kind == .continueRun ? "/continue" : "/restart"), "POST", [:])
      } catch {
        guard kind == .continueRun, (error as? ChatFailure)?.code == "RUN_CHECKPOINT_CONSUMED" else {
          problem = error.localizedDescription
          return
        }
      }
      done = true
      changed()
    }
  }

  var body: some View {
    if let runID {
      VStack(alignment: .leading, spacing: 6) {
        if done {
          Text(kind == .continueRun ? L("Run continued") : L("Run restarted")).font(.subheadline.weight(.semibold))
          Text(kind == .continueRun ? L("The agent picks up where it stopped.")
            : L("The repaired local model is handling a new run.")).font(.caption).foregroundStyle(.secondary)
        } else {
          NativeCardButton(title: busy ? progress : title, prominent: true, disabled: busy) { press(runID) }
        }
        if let problem {
          NativeCardProblem(message: problem, retry: nil)
        }
      }
    }
  }
}

/// The in-chat connect-or-grant request for Google and Microsoft (`metadata.card`). Both fields are authored
/// by the tool that failed, never by a model. The connect remedy starts the provider's own consent in the
/// system browser for the one permission the card names; Manage opens the account's settings screen.
struct NativeScopeRequestCard: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.webAuthenticationSession) private var browser
  let api: ChatAPI
  let message: ChatValue
  let navigate: (String) -> Void
  @State private var busy = false
  @State private var problem: String?

  private static let google: Set<String> = [
    "gmail.read", "gmail.compose", "gmail.send", "gmail.modify", "calendar.read", "calendar.freebusy",
    "calendar.write", "meet.create", "contacts.read", "drive.read", "docs.read", "docs.write", "sheets.read",
    "sheets.write", "slides.read"
  ]
  private static let microsoft: Set<String> = [
    "mail.read", "calendar.read", "calendar.write", "teams.teams.read", "teams.channels.read",
    "teams.channels.send", "teams.chats.read", "teams.chats.send", "teams.meetings.create", "onedrive.read",
    "sharepoint.read", "excel.write"
  ]

  private var request: (provider: String, capability: String)? {
    let card = message["metadata"]["card"]
    let id = card["capabilityId"].text
    switch card["kind"].text {
    case "google_scope_request" where Self.google.contains(id): return ("google", id)
    case "microsoft_scope_request" where Self.microsoft.contains(id): return ("microsoft", id)
    default: return nil
    }
  }

  var body: some View {
    if let request {
      let copy = request.provider + "Capability." + request.capability
      let google = request.provider == "google"
      let connect = message["metadata"]["card"]["remedy"].text == "connect"
      NativeCardPanel {
        Text(connect
          ? (google ? L("Google account needed") : L("Microsoft account needed")) : L("Permission needed"))
          .font(.caption.weight(.semibold)).foregroundStyle(palette.textMuted)
        Text(L(copy + ".label")).font(.headline)
        Text(L(copy + ".description")).font(.subheadline)
        if let problem { NativeCardProblem(message: problem, retry: connect ? { grant(request) } : nil) }
        NativeCardButton(
          title: busy ? L("Opening…")
            : google ? (connect ? L("Connect Google") : L("Manage Google services"))
            : (connect ? L("Connect Microsoft") : L("Manage Microsoft 365")),
          prominent: true, disabled: busy
        ) {
          if connect { grant(request) } else {
            navigate(google ? "/settings/google" : "/admin/apps/integrations/microsoft-365")
          }
        }
      }
    }
  }

  /// One permission, chosen by the card: consent asks for exactly it, never the whole catalog.
  @MainActor private func grant(_ request: (provider: String, capability: String)) {
    guard !busy else { return }
    busy = true
    problem = nil
    Task {
      defer { busy = false }
      do {
        let state = UUID().uuidString.lowercased()
        let identity = ClientsConnections.appIdentity()
        let body = ClientsConnections.startBody(capabilities: [request.capability], state: state)
        let result = try await api.get(
          "/api/v1/comms/connections/" + request.provider + "/start", "POST", body)
        try Task.checkCancellation()
        guard api.isActive, let url = URL(string: result["authorizeUrl"].text), url.scheme == "https",
          url.user == nil, url.password == nil else { throw URLError(.badURL) }
        let callback = try await browser.authenticate(using: url, callbackURLScheme: identity.scheme)
        try Task.checkCancellation()
        guard ClientsConnections.validCallback(
          callback, scheme: identity.scheme, provider: request.provider, state: state) else {
          problem = connectionsText("page.callbackRetry")
          return
        }
      } catch {
        guard (error as NSError).domain != ASWebAuthenticationSessionError.errorDomain
          || (error as NSError).code != ASWebAuthenticationSessionError.canceledLogin.rawValue else { return }
        if api.isActive { problem = error.localizedDescription }
      }
    }
  }
}

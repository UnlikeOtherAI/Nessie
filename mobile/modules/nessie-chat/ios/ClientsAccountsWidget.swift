import SwiftUI

/// The page's one writer, as the web's: changes go in turn, each carrying the revision the last answer gave.
@MainActor
final class AccountsWidgetEditor: ObservableObject {
  @Published private var record: ChatValue = .null
  @Published private var pending: [AccountsWidgetChange] = []
  /// What the page draws and builds the next change from.
  var widget: ChatValue { accountsWidgetDraft(record, pending) }
  @Published private(set) var failure: String?
  @Published private(set) var conflict = false
  @Published var error: String?
  private var queue: Task<Void, Never>?
  private var waiting = 0

  func read(_ api: ChatAPI, _ path: String) async {
    guard waiting == 0 else { return }
    do {
      let fresh = try await api.get(path)
      // Another person's change, or a refetch, arrives with a newer revision.
      if waiting == 0 && fresh["revision"].count >= record["revision"].count { record = fresh }
      failure = nil
    } catch {
      if !Task.isCancelled && record == .null { failure = accountsText("web.page.error") }
    }
  }

  func save(_ api: ChatAPI, _ path: String, _ fields: [String: Any], then: @escaping () -> Void = {}) {
    let change = AccountsWidgetChange(fields: fields.mapValues(accountsWidgetValue))
    pending.append(change)
    let previous = queue
    waiting += 1
    queue = Task {
      await previous?.value
      defer { waiting -= 1 }
      // Dropped with the change before it, which the server refused.
      guard pending.contains(where: { $0.id == change.id }) else { return }
      var body = accountsWidgetWire(change)
      body["revision"] = record["revision"].count
      do {
        record = try await api.get(path, "PATCH", body)
        pending.removeAll { $0.id == change.id }
        (conflict, error) = (false, nil)
        then()
      } catch {
        // As the web's draft: what was not written goes back to what is saved.
        pending = []
        let refused = error as? ChatFailure
        if refused?.code == "REVISION_STALE", let live = refused?.details["widget"], live != .null {
          (record, conflict, self.error) = (live, true, nil)
        } else {
          self.error = accountsRefusal(error, [:], fallback: "accounts.changeError")
        }
      }
    }
  }
}

/// What every step of the page needs: the widget as held, and the one way to change it.
struct AccountsWidgetContext {
  let api: ChatAPI
  let endpoint: ChatValue
  let widget: ChatValue
  let refused: String?
  let change: ([String: Any]) -> Void
  var path: String { "/api/v1/comms/website-chat/" + endpoint.id }
  func appearance(_ field: String, _ value: Any) { change(["appearance": [field: value]]) }
  func intake(_ field: String, _ value: Any) { change(["intake": [field: value]]) }
  func limits(_ field: String, _ value: Any) { change(["limits": [field: value]]) }
  /// The wire takes consent whole, so one field rides on the object held now.
  func consent(_ field: String, _ value: Any) {
    var consent = accountsJSON(widget["intake"]["consent"]) as? [String: Any] ?? [:]
    consent[field] = value
    intake("consent", consent)
  }
}

struct AccountsWidget<Team: View, Services: View>: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let navigate: (String) -> Void
  let reload: () -> Void
  /// Who answers: the channel's people and agents, the same sections every channel has.
  @ViewBuilder let team: () -> Team
  @ViewBuilder let services: () -> Services
  @StateObject private var editor = AccountsWidgetEditor()
  @State private var agents: [ChatValue]?
  private var path: String { "/api/v1/comms/website-chat/" + endpoint.id }

  var body: some View {
    Group {
      if editor.widget != .null {
        steps(context)
      } else if let failure = editor.failure {
        Text(failure).foregroundStyle(.secondary)
        Button(accountsText("common.retry")) { Task { await editor.read(api, path) } }
      } else {
        ProgressView()
      }
    }
    .task {
      await readAgents()
      // The web reads the widget again every minute.
      while !Task.isCancelled {
        await editor.read(api, path)
        try? await Task.sleep(nanoseconds: 60_000_000_000)
      }
    }
  }

  private var context: AccountsWidgetContext {
    let refused = editor.error ?? (editor.conflict ? "conflict" : nil)
    return AccountsWidgetContext(api: api, endpoint: endpoint, widget: editor.widget, refused: refused) { fields in
      editor.save(api, path, fields) { if fields["label"] != nil { reload() } }
    }
  }

  private func readAgents() async {
    guard endpoint["canManageAgents"].yes else { return }
    agents = try? await api.get(accountsAPI + "/" + endpoint.id + "/agents")["agents"].items
  }

  @ViewBuilder private func steps(_ context: AccountsWidgetContext) -> some View {
    Section {
      AccountsWidgetStatus(widget: context.widget, agents: agents)
      if editor.conflict { AccountsWarning(text: accountsText("web.page.conflict")) }
      if let error = editor.error { AccountsWarning(text: error) }
    }
    AccountsWidgetPreview(widget: context.widget)
    AccountsWidgetLook(context: context, navigate: navigate)
    AccountsWidgetLanguages(widget: context.widget, appearance: context.appearance)
    AccountsWidgetIntake(context: context)
    AccountsWidgetAnswers(context: context, agents: agents, reload: reload)
    team()
    AccountsWidgetFolders(context: context)
    services()
    AccountsWidgetLimits(context: context)
    AccountsWidgetInstall(context: context, navigate: navigate, reload: reload)
  }
}

/// What needs a person's attention wins over "all is well", and names the step that fixes it.
struct AccountsWidgetStatus: View {
  let widget: ChatValue
  let agents: [ChatValue]?

  var body: some View {
    let status = self.status
    let icon = status.warning ? "exclamationmark.triangle" : status.live ? "checkmark.circle" : "circle"
    Label(status.text, systemImage: icon)
      .foregroundStyle(status.warning ? Color.orange : status.live ? Color.green : Color.secondary)
  }

  private struct Shown {
    let text: String
    var warning = true
    var live = false
  }

  private var status: Shown {
    let limits = widget["limits"]
    let domains = limits["allowedDomains"].items.map(\.text)
    let domain = domains.first
    let live = widget["seen"]["lastSeenAt"] != .null && domain != nil
    let named = { (key: String) in accountsText("web.page.status." + key, ["domain": domain ?? ""]) }
    let refusedHost = accountsWidgetHost(widget["seen"]["refused"]["origin"].text)
    let answering = agents?.contains { ["auto", "draft"].contains($0["mode"].text) }
    if limits["hiddenOnWebsites"].yes { return Shown(text: named("hidden")) }
    if limits["autoRepliesPaused"].yes { return Shown(text: named("paused")) }
    if domain != nil, let refusedHost, !domains.contains(refusedHost) { return Shown(text: named("refused")) }
    // Known only to whoever may read the channel's agents; nobody else is told there is none.
    if answering == false { return Shown(text: named(live ? "noAgentLive" : "noAgent")) }
    if answering == true && widget["answerSources"].items.isEmpty && live { return Shown(text: named("noFolders")) }
    return Shown(text: named(live ? "live" : "notLive"), warning: false, live: live)
  }
}

/// The hostname of an origin, so one press adds exactly it.
func accountsWidgetHost(_ origin: String) -> String? { URL(string: origin)?.host?.lowercased() }

/// A hostname as Allowed websites stores it, or nil when it is not one.
func accountsWidgetDomain(_ value: String) -> String? {
  let domain = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  let pattern = "^(\\*\\.)?([a-z0-9-]+\\.)+[a-z0-9-]+$|^localhost$"
  guard !domain.isEmpty, domain.count <= 253, domain.range(of: pattern, options: .regularExpression) != nil else {
    return nil
  }
  return domain
}

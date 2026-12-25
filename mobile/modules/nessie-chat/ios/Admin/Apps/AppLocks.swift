import NessieUI
import SwiftUI

/// An app's locks in words, shared by the app's Manage tab and the company's Locked apps.
enum AppLockCopy {
  static func scopes(_ app: ChatValue) -> [String] { app["lockScopes"].appsStrings }

  static func locked(_ app: ChatValue, _ scope: String) -> Bool {
    app["locks"].items.contains { $0["scope"].text == scope }
  }

  static func sentence(_ lock: ChatValue, names: [String: String]) -> String {
    let date = AppsText.date(lock["lockedAt"].text)
    let name = names[lock["lockedBy"].text]
    let values = [
      "datePart": date.isEmpty ? "" : " " + adminText("apps.locks.since", ["date": date]),
      "byPart": name.map { " " + adminText("apps.locks.by", ["name": $0]) } ?? "",
    ]
    return lock["scope"].text == "instance"
      ? adminText("apps.locks.sentence.instance", values)
      : adminText("apps.locks.sentence.organization", values)
  }

  static func action(_ scope: String, locked: Bool) -> String {
    let instance = scope == "instance"
    let audience = [
      "audience": instance
        ? adminText("apps.locks.audience.instance") : adminText("apps.locks.audience.organization")
    ]
    if locked {
      return instance
        ? adminText("apps.locks.action.unlock.instance", audience)
        : adminText("apps.locks.action.unlock.organization", audience)
    }
    return instance
      ? adminText("apps.locks.action.lock.instance", audience)
      : adminText("apps.locks.action.lock.organization", audience)
  }

  static func held(_ app: ChatValue, _ scope: String) -> String {
    if app["managedByIntegration"].yes { return adminText("apps.locks.held.integration") }
    return scope == "instance"
      ? adminText("apps.locks.held.instance") : adminText("apps.locks.held.organization")
  }

  /// The locks in force that are somebody else's to lift.
  static func heldScopes(_ app: ChatValue) -> [String] {
    let mine = scopes(app)
    return app["locks"].items.map { $0["scope"].text }.filter { !mine.contains($0) }
  }

  /// People by id, "you" for the viewer, so a lock can say who set it.
  static func names(_ session: AdminSession) async -> [String: String] {
    var names: [String: String] = [:]
    let users = (try? await session.get("/api/v1/identity/users").items) ?? []
    for user in users { names[user.id] = user.label }
    names[session.viewer.userID] = adminText("apps.locks.you")
    return names
  }
}

/// Manage, Lock: what holds the app, what the viewer can change, and who can change the rest.
struct AppLockSection: View {
  let session: AdminSession
  let app: ChatValue
  let onChanged: () -> Void

  @State private var names: [String: String] = [:]
  @State private var pending = ""
  @State private var confirming = false
  @StateObject private var write = AppsWrite()

  private var instance: Bool { pending == "instance" }

  private var confirmTitle: String {
    let values = [
      "name": app["displayName"].text,
      "audience": instance
        ? adminText("apps.locks.confirm.audience.instance")
        : adminText("apps.locks.confirm.audience.organization"),
    ]
    return instance
      ? adminText("apps.locks.confirm.title.instance", values)
      : adminText("apps.locks.confirm.title.organization", values)
  }

  var body: some View {
    let locks = app["locks"].items
    let scopes = AppLockCopy.scopes(app)
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("apps.manage.lock"))
      if locks.isEmpty {
        AppsProse(text: adminText("apps.locks.openSentence"))
      } else {
        ForEach(locks, id: \.self) { lock in
          AppsProse(text: AppLockCopy.sentence(lock, names: names))
        }
        AppsProse(text: adminText("apps.locks.consequence"))
      }
      ForEach(AppLockCopy.heldScopes(app), id: \.self) { scope in
        NessieNotice(AppLockCopy.held(app, scope), title: AppLockCopy.action(scope, locked: true))
          .nessiePageMargin()
      }
      ForEach(scopes, id: \.self) { scope in
        let isLocked = AppLockCopy.locked(app, scope)
        AppsAction(title: AppLockCopy.action(scope, locked: isLocked), disabled: write.busy) {
          if isLocked {
            apply(scope, locked: false)
          } else {
            pending = scope
            confirming = true
          }
        }
      }
      if scopes.isEmpty && locks.isEmpty {
        AppsProse(
          text: app["managedByIntegration"].yes
            ? adminText("apps.locks.unavailable.integration")
            : adminText("apps.locks.unavailable.organization"))
      }
      AppsFailure(message: write.failure)
    }
    .task { names = await AppLockCopy.names(session) }
    .nessieConfirm(
      confirmTitle, isPresented: $confirming,
      message: instance
        ? adminText("apps.locks.confirm.body.instance") : adminText("apps.locks.confirm.body.organization"),
      confirmTitle: AppLockCopy.action(pending, locked: false),
      cancelTitle: adminText("apps.connect.cancel"), destructive: false
    ) { apply(pending, locked: true) }
  }

  private func apply(_ scope: String, locked: Bool) {
    write.run(session, fallback: adminText("apps.locks.changeError")) {
      try await session.post(
        "/api/v1/integrations/mcp/catalog/\(adminSegment(app.id))/\(locked ? "lock" : "unlock")",
        ["scope": scope])
      onChanged()
    }
  }
}

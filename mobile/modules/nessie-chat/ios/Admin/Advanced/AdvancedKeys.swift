import NessieUI
import SwiftUI

/// An access key with the level that decides over it: which one applies, and which one is locked or overridden.
struct AdvancedKey: Identifiable {
  static let scopes = ["organization", "team", "project", "personal"]

  let raw: ChatValue
  var effective = false
  var lockedBy: String?
  var overriddenBy: String?
  var projectName = ""

  var id: String { raw["reference"].text }
  var name: String { raw["name"].text }
  var scope: String { raw["scopeType"].text }
  var active: Bool { raw["status"].text == "active" }
  var locked: Bool { raw["locked"].yes }
  var manageable: Bool { raw["viewerMayManage"].yes && active }

  static func scopeName(_ scope: String) -> String { adminText("settings.secrets.scopes." + scope) }

  /// Every key of this team, each resolved along its own chain of organisation, team, project and person.
  static func resolve(_ secrets: [ChatValue], projects: [ChatValue], viewer: AdminViewer) -> [AdvancedKey] {
    secrets.compactMap { secret in
      let scope = secret["scopeType"].text
      let place = secret["scopeId"].text
      if scope == "team", place != viewer.teamID { return nil }
      let project = scope == "project" ? place : viewer.raw["context"]["projectId"].text
      func inChain(_ other: ChatValue) -> Bool {
        switch other["scopeType"].text {
        case "personal": return other["scopeId"].text == viewer.userID
        case "team": return other["scopeId"].text == viewer.teamID
        case "project": return other["scopeId"].text == project
        default: return true
        }
      }
      var key = AdvancedKey(raw: secret)
      if scope == "project" {
        key.projectName = projects.first { $0.id == place }?["name"].text ?? place
      }
      guard key.active, inChain(secret) else { return key }
      let chain = secrets.filter {
        $0["name"].text == key.name && $0["status"].text == "active" && inChain($0)
      }
      key.settle(chain)
      return key
    }
  }

  private mutating func settle(_ chain: [ChatValue]) {
    var winner: ChatValue?
    var lockedAt: String?
    for scope in Self.scopes {
      guard let candidate = chain.first(where: { $0["scopeType"].text == scope }) else { continue }
      winner = candidate
      if candidate["locked"].yes {
        lockedAt = scope
        break
      }
    }
    if winner?["reference"].text == id {
      effective = true
    } else if let lockedAt, rank(lockedAt) < rank(scope) {
      lockedBy = lockedAt
    } else {
      overriddenBy = winner?["scopeType"].text
    }
  }

  private func rank(_ scope: String) -> Int { Self.scopes.firstIndex(of: scope) ?? 0 }

  var standing: String {
    if !active { return adminText("settings.secrets.statuses." + raw["status"].text) }
    if let lockedBy {
      return adminText("settings.secrets.lockedBy", ["scope": Self.scopeName(lockedBy).lowercased()])
    }
    if let overriddenBy {
      return adminText("settings.secrets.overriddenBy", ["scope": Self.scopeName(overriddenBy).lowercased()])
    }
    var words = [String]()
    if effective { words.append(adminText("settings.secrets.effective")) }
    if locked { words.append(adminText("settings.secrets.locked")) }
    return words.joined(separator: " · ")
  }
}

struct AdvancedKeys: View {
  let session: AdminSession
  let refresh: Int
  @StateObject private var actions = AdvancedActions()
  @State private var revoked = false
  @State private var creating = false
  @State private var selected: AdvancedKey?

  var body: some View {
    AdvancedText(adminText("settings.secrets.intro"), role: .ink)
    AdvancedText(
      adminText("settings.secrets.metadataNotice") + " " + adminText("settings.secrets.cascade"))
    AdvancedButton(adminText("settings.secrets.addKey"), variant: .primary) {
      actions.notice = nil
      creating = true
    }
    NessieSection {
      NessieSwitchRow(adminText("settings.secrets.showRevoked"), isOn: $revoked)
    }
    AdvancedOutcome(actions: actions)
    AdvancedRead(
      key: "keys", version: refresh + actions.version, failure: adminText("common.forms.actionFailed"),
      load: {
        let secrets = try await session.get("/api/v1/workflows/secrets").items
        let projects = (try? await session.get("/api/v1/tasks/projects"))?.items ?? []
        return (secrets, projects)
      },
      content: { loaded in list(loaded.0, projects: loaded.1) })
  }

  private func list(_ secrets: [ChatValue], projects: [ChatValue]) -> some View {
    let keys = AdvancedKey.resolve(secrets, projects: projects, viewer: session.viewer)
      .filter { $0.active != revoked }
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if keys.isEmpty {
        NessieEmptyState(
          revoked ? adminText("settings.secrets.empty.revoked") : adminText("settings.secrets.empty.active"))
      } else {
        AdvancedPages(keys, id: \.id) { key in
          NessieListRow(
            key.name, subtitle: about(key), accessory: .chevron, subtitleLines: 4
          ) { selected = key }
        }
        .id(revoked)
      }
    }
    .nessieSheet(
      adminText("settings.secrets.addKey"), isPresented: $creating, size: .large
    ) {
      AdvancedKeyForm(session: session, projects: projects) {
        creating = false
        finish(adminText("settings.secrets.saved"))
      }
    }
    .nessieSheet(selected?.name ?? "", isPresented: .advancedPresence($selected), size: .large) {
      if let selected {
        AdvancedKeyDetails(session: session, key: selected) { said in
          self.selected = nil
          finish(said)
        }
        .id(selected.id)
      }
    }
  }

  private func finish(_ said: String) {
    actions.notice = said
    actions.refresh()
  }

  private func about(_ key: AdvancedKey) -> String {
    let login = [key.raw["userName"].text, key.raw["webAddress"].text]
    let place = [AdvancedKey.scopeName(key.scope), key.projectName, key.standing]
    return [login, place].map { $0.filter { !$0.isEmpty }.joined(separator: " · ") }
      .filter { !$0.isEmpty }.joined(separator: "\n")
  }
}

/// One key: its name to use elsewhere, its value after signing in again, its details and its end.
private struct AdvancedKeyDetails: View {
  let session: AdminSession
  let key: AdvancedKey
  let done: (String) -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var editing = false
  @State private var revoking = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if editing {
        AdvancedKeyForm(session: session, projects: [], key: key) { done(adminText("settings.secrets.updated")) }
        AdvancedButton(adminText("settings.common.cancel")) { editing = false }
      } else {
        AdvancedCopyField(label: adminText("settings.secrets.secretKey"), value: key.name)
        AdvancedCopyField(label: adminText("settings.secrets.reference"), value: key.id)
        if !key.raw["note"].text.isEmpty {
          AdvancedField(adminText("settings.secrets.note")) {
            Text(key.raw["note"].text).nessieText(.body, .ink)
          }
        }
        if key.manageable { controls }
      }
    }
    .nessieConfirm(
      adminText("settings.secrets.revokeKeyTitle"), isPresented: $revoking,
      message: adminText("settings.secrets.revokeConfirmation", ["name": key.name]),
      confirmTitle: adminText("settings.secrets.revokeSecret"),
      cancelTitle: adminText("settings.common.cancel"), destructive: true, onConfirm: revoke)
  }

  @ViewBuilder private var controls: some View {
    AdvancedKeyReveal(session: session, reference: key.id)
    AdvancedOutcome(actions: actions)
    AdvancedButton(adminText("settings.secrets.edit"), icon: .pencil, disabled: actions.busy != nil) {
      editing = true
    }
    AdvancedButton(
      actions.busy == nil ? adminText("settings.secrets.revoke") : adminText("settings.secrets.revoking"),
      destructive: true, loading: actions.busy != nil
    ) { revoking = true }
  }

  private func revoke() {
    actions.run("revoke", saying: adminText("settings.secrets.revokeFailed")) {
      try await session.post("/api/v1/workflows/secrets/" + advancedSegment(key.id) + "/revoke")
      done(adminText("settings.secrets.revoked"))
    }
  }
}

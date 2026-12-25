import Foundation

/// The capability rows one app projects, split by whether a switch can move them.
struct AppAccessProjection {
  var grantable: [(id: String, policyKey: String)] = []
  var open: [String] = []
  var waiting = 0
  var waitingConnectionID: String?

  init(tools: [ChatValue], connectionIDs: [String]) {
    let connections = Set(connectionIDs)
    for tool in tools where connections.contains(tool["mcpInstanceId"].text) {
      if tool["status"].text == "pending_review" {
        waiting += 1
        if waitingConnectionID == nil { waitingConnectionID = tool["mcpInstanceId"].text }
        continue
      }
      guard tool["enabled"].yes, tool["status"].text == "active" else { continue }
      if tool["requiresExplicitGrant"].yes {
        grantable.append((tool.id, tool["policyKey"].text))
      } else {
        open.append(tool["policyKey"].text)
      }
    }
  }
}

/// One agent's standing with the app.
struct AppAccessRow: Identifiable {
  let id: String
  let name: String
  let role: String
  let assistant: Bool
  let managed: Bool
  let granted: Int
  let total: Int
  let openCount: Int
  let openUsable: Int
  let reaches: Bool

  /// Whether the switch reads as on.
  var on: Bool { granted > 0 }
  var allowed: Bool { granted > 0 || openUsable > 0 }

  var summary: String {
    if !managed { return adminText("apps.agentAccess.canUseApp") }
    if openCount > 0 {
      return adminText(
        "apps.agentAccess.canUseOpen",
        [
          "usable": String(granted + openUsable), "total": String(total + openCount),
          "open": String(openCount),
        ])
    }
    if granted == 0 { return adminText("apps.agentAccess.noAccess") }
    if granted < total {
      return adminText("apps.agentAccess.canUseSome", ["granted": String(granted), "total": String(total)])
    }
    return total == 1
      ? adminText("apps.agentAccess.canUseOne")
      : adminText("apps.agentAccess.canUseAll", ["count": String(total)])
  }

  var note: String? {
    if !managed || reaches || (granted == 0 && openUsable == 0) { return nil }
    return adminText("apps.agentAccess.allowedNoAccount")
  }

  /// An agent the server says can use the app, for a viewer or app with no switch.
  init(observed agent: ChatValue) {
    id = agent["agentId"].text
    name = agent["name"].text
    role = agent["role"].text
    assistant = false
    managed = false
    granted = 0
    total = 0
    openCount = 0
    openUsable = 0
    reaches = true
  }

  /// The personal assistant holds what is not denied; a shared agent holds only what is allowed.
  init(target: ChatValue, projection: AppAccessProjection, reachable: Set<String>) {
    let policy = target["toolPolicy"]
    let personal = target["agentKind"].text == "personal_assistant"
    id = target.id
    name = target["name"].text
    role = target["role"].text
    assistant = personal
    managed = true
    granted = projection.grantable.filter {
      personal ? policy[$0.policyKey].appsBool != false : policy[$0.policyKey].appsBool == true
    }.count
    total = projection.grantable.count
    openCount = projection.open.count
    openUsable = projection.open.filter { policy[$0].appsBool != false }.count
    reaches = reachable.contains(target.id)
  }
}

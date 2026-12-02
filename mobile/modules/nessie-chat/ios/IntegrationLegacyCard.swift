import SwiftUI

/// The persistent result-card shape in packages/schemas/src/integrations.ts.
struct LegacyIntegrationCard {
  enum Status: String {
    case idle, queued, running, completed, failed, warning
    case needsSetup = "needs_setup"

    var label: String {
      switch self {
      case .idle: L("Idle")
      case .queued: L("Queued")
      case .running: L("Running")
      case .needsSetup: L("Needs setup")
      case .completed: L("Completed")
      case .failed: L("Failed")
      case .warning: L("Warning")
      }
    }
  }

  let kind: String
  let title: String
  let status: Status
  let product: String
  let summary: String
  let isActivity: Bool
  let fields: [ChatValue]
  let actions: [ChatValue]

  private static func nonEmpty(_ value: ChatValue) -> Bool {
    !value.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  private static func optionalArray(_ raw: ChatValue?) -> [ChatValue]? {
    guard let raw else { return [] }
    guard case .array(let items) = raw else { return nil }
    return items
  }

  init?(_ raw: ChatValue) {
    guard case .object(let properties) = raw,
      ["integration", "project_board", "security_review"].contains(raw["kind"].text),
      Self.nonEmpty(raw["title"]), let status = Status(rawValue: raw["status"].text),
      properties["role"] == nil || ["activity", "result"].contains(raw["role"].text),
      properties["productSlug"] == nil || Self.nonEmpty(raw["productSlug"]),
      let fields = Self.optionalArray(properties["fields"]), let actions = Self.optionalArray(properties["actions"])
    else { return nil }
    if let summary = properties["summary"] {
      guard case .string = summary else { return nil }
    }
    let links = actions.filter { $0["type"].text != "open_deep_water_research_launcher" }
    guard fields.allSatisfy({ Self.nonEmpty($0["label"]) && Self.nonEmpty($0["value"]) }),
      links.allSatisfy({ action in
        guard case .object(let fields) = action, Self.nonEmpty(action["label"]) else { return false }
        return (fields["type"] == nil || action["type"].text == "link")
          && (fields["href"] == nil || !action["href"].text.isEmpty)
          && (fields["variant"] == nil || ["primary", "secondary"].contains(action["variant"].text))
      })
    else { return nil }
    kind = raw["kind"].text
    title = raw["title"].text
    self.status = status
    switch raw["productSlug"].text {
    case "deep-water": product = "Deep Water"
    case "deeptest": product = "DeepTest"
    case "buildme": product = "buildme.live"
    case "deepsignal": product = "DeepSignal"
    default: product = L("Integration")
    }
    summary = raw["summary"].text
    isActivity = raw["role"].text == "activity"
    self.fields = fields
    self.actions = links
  }

  func href(_ action: ChatValue) -> String? {
    let raw = action["href"].text
    guard raw.utf16.count <= 2048, !raw.contains("\\"),
      !raw.unicodeScalars.contains(where: {
        $0.value < 32 || $0.value == 127 || CharacterSet.whitespacesAndNewlines.contains($0)
      })
    else { return nil }
    if ["project_board", "security_review"].contains(kind),
      raw.range(of: #"^/channels/[A-Za-z0-9_-]+$"#, options: .regularExpression) != nil
    { return raw }
    guard raw.lowercased().hasPrefix("https://"),
      let url = URLComponents(string: raw), let host = url.host, !host.isEmpty,
      url.user == nil, url.password == nil
    else { return nil }
    return url.url?.absoluteString
  }
}

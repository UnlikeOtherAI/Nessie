import Foundation

/// What the New session form may offer and whether the choice stands, as
/// `NewSessionDialog` decides it from the computer's reported model catalog.
struct DevStartChoices {
  private static let names = ["codex": "Codex", "claude": "Claude Code"]
  let hasCatalog: Bool
  let showChoices: Bool
  let providers: [String]
  let provider: String
  let listed: String
  let models: [ChatValue]
  let selected: ChatValue?
  let efforts: [String]
  /// A model or effort the computer does not offer: Start waits for another.
  let invalid: Bool

  var providerMissing: Bool { !providers.isEmpty && !providers.contains(provider) }
  var providerName: String { Self.name(provider) }
  static func name(_ provider: String) -> String { names[provider] ?? provider }
  static func offered(_ catalog: ChatValue) -> [String] {
    ["codex", "claude"].filter { catalog["providers"][$0] != .null }
  }

  init(catalog: ChatValue, agent: String, model: String, effort: String) {
    hasCatalog = catalog != .null
    providers = Self.offered(catalog)
    provider = agent
    let entry = catalog["providers"][provider]
    listed = entry["status"].text
    models = listed == "listed" ? entry["models"].items : []
    selected = models.first {
      model.isEmpty ? $0["isDefault"].yes : $0["selectable"].yes && $0.id == model
    }
    efforts = (selected?["efforts"].items ?? []).filter { $0["selectable"] != .flag(false) }
      .map { $0["level"].text }
    showChoices = hasCatalog || !model.isEmpty || !effort.isEmpty || agent != "codex"
    let hasModel = selected != nil
    let hasEffort = efforts.contains(effort)
    invalid = showChoices && (!hasModel || (!effort.isEmpty && !hasEffort))
  }

  var invalidKey: String {
    if listed == "unavailable" { return "newSession.unavailable.model_unavailable" }
    return listed == "listed" ? "newSession.chooseModel" : "newSession.modelsUnknown"
  }
}

/// Why a start did not go through, in the web's words for each code.
enum DevStartRefusal {
  private static let known: Set<String> = [
    "coding_session_folder_unreachable", "coding_session_path_invalid", "coding_session_quota_exceeded",
    "coding_session_root_unavailable", "coding_session_root_unknown", "not_started", "outcome_unknown",
    "coding_session_model_unavailable"
  ]

  static func words(_ status: ChatValue, attempt: [String: String]?, root: String) -> String? {
    switch status["state"].text {
    case "unavailable": return devWord("newSession.unavailable", status["reason"].text)
    case "refused":
      let code = status["code"].text
      guard known.contains(code) else { return devText("newSession.refused.other") }
      var folder = attempt?["root"] ?? root
      if code == "coding_session_folder_unreachable", let attempt, let base = attempt["root"] {
        folder = attempt["path"].map { base + "/" + $0 } ?? base
      }
      return devText("newSession.refused." + code, ["folder": folder])
    default: return nil
    }
  }

  static func modelRefused(_ status: ChatValue) -> Bool {
    status["state"].text == "unavailable" && status["reason"].text == "model_unavailable"
      || status["state"].text == "refused" && status["code"].text == "coding_session_model_unavailable"
  }
}

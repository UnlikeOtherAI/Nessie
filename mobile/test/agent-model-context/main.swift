import Foundation

// The model catalogue also builds display text and reads saved agent records.
func adminText(_ key: String, _ values: [String: String] = [:]) -> String { key }
struct AdminAgentRecord {
  let provider: String
  let value: ChatValue
}
enum AdminAgentWords {
  static func joined(_ parts: [String?], _ separator: String) -> String {
    parts.compactMap { $0 }.joined(separator: separator)
  }
  static func number(_ value: Int) -> String { String(value) }
  static func number(_ value: ChatValue) -> String { String(value.count) }
  static func adminCount(_ key: String, _ count: Int, _ values: [String: String]) -> String { key }
}

func model(_ fields: [String: ChatValue] = [:]) -> AdminAgentOption {
  let local: [String: ChatValue] = [
    "model": .string("small"), "provider": .string("local/ollama"), "source": .string("local"),
    "localInferenceHostId": .string("computer"), "localManifestDigest": .string("build"),
  ]
  return AdminAgentOption(.object(local.merging(fields) { _, next in next }))
}

precondition(model().requiresContextEntry)
let entered = model(["contextWindowTokens": .number(8192), "localContextSource": .string("entered")])
precondition(entered.needsContext && !entered.requiresContextEntry)
precondition(!model(["contextWindowTokens": .number(8192), "localContextSource": .string("reported")]).needsContext)
precondition(!model(["localCliEngine": .string("codex")]).requiresContextEntry)
precondition(!model(["source": .string("personal_plan")]).requiresContextEntry)
precondition(!model(["localInferenceHostId": .string("")]).requiresContextEntry)

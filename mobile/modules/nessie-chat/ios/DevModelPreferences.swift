import Foundation

/// The row logic of Dev's model preferences that stays native: which rows are complete enough
/// to show, and how a save conflict rebases one person's edits onto a teammate's newer table
/// (port of rebaseDevModelRows). The prompt itself is never compiled here — the preview route
/// answers with the shared compiler's text. Mirrors DevModelPreferences.kt.
enum DevModelPreferences {
  /// The preset work-type keys the pickers offer; their words come from the Dev catalogue.
  static let workTypeKeys = [
    "daily_driver", "standard_coding", "tiny_jobs", "complex_coding_architecture", "ui_design",
    "getting_unstuck", "coding_performance", "research", "review"
  ]

  /// A plain non-empty check; the server decides what is complete enough to compile.
  static func isComplete(_ row: ChatValue) -> Bool {
    !row["modelSlug"].text.trimmingCharacters(in: .whitespaces).isEmpty
      && (row["workTypeKey"] != .null || !row["workTypeCustom"].text.trimmingCharacters(in: .whitespaces).isEmpty)
  }

  /// Rebases a person's unsaved rows (relative to base) onto fresher server rows by row id:
  /// field-level local edits win, deletes are honoured, one side's reorder wins, new rows append.
  static func rebase(base: [ChatValue], local: [ChatValue], server: [ChatValue]) -> [ChatValue] {
    let baseById = Dictionary(uniqueKeysWithValues: base.map { ($0.id, $0) })
    let localComplete = local.filter(isComplete)
    let localById = Dictionary(uniqueKeysWithValues: localComplete.map { ($0.id, $0) })
    let serverIds = Set(server.map(\.id))
    let deletedIds = Set(base.filter { localById[$0.id] == nil }.map(\.id))
    let fields = ["modelSlug", "workTypeKey", "workTypeCustom", "effort", "maxEffort", "notes"]

    var surviving: [ChatValue] = []
    for serverRow in server where !deletedIds.contains(serverRow.id) {
      guard let baseRow = baseById[serverRow.id], let localRow = localById[serverRow.id] else {
        surviving.append(serverRow)
        continue
      }
      var next = serverRow
      for field in fields where localRow[field] != baseRow[field] {
        next = next.devReplacing([field: localRow[field]])
      }
      surviving.append(next)
    }

    let baseSurviving = base.map(\.id).filter { localById[$0] != nil && serverIds.contains($0) }
    let localSurviving = localComplete.map(\.id).filter { baseById[$0] != nil && serverIds.contains($0) }
    var ordered = surviving
    if baseSurviving.count == localSurviving.count
      && zip(baseSurviving, localSurviving).contains(where: { $0 != $1 }) {
      let byId = Dictionary(uniqueKeysWithValues: surviving.map { ($0.id, $0) })
      let reordered = localSurviving.compactMap { byId[$0] }
      let reorderedIds = Set(reordered.map(\.id))
      ordered = reordered + surviving.filter { !reorderedIds.contains($0.id) }
    }
    let added = localComplete.filter { baseById[$0.id] == nil && !serverIds.contains($0.id) }
    return ordered + added
  }

  /// The rows Nessie ships, as `DEV_MODEL_PRESET_DEFAULTS` in packages/schemas lists them. A row is put
  /// back to these, and a slug that is still the shipped one is not called a typo.
  static let presets: [String: Preset] = [
    "opus-daily": Preset("claude-opus-5-5", "daily_driver", "medium", nil,
                         "Long-running and complex work, and anything no other row covers."),
    "sol-coding": Preset("sol-6.2", "standard_coding", "medium", "xhigh",
      "Features and fixes with a clear scope. Use the maximum effort after a failed check or a rejected review."),
    "sol-tiny": Preset("sol-6.2", "tiny_jobs", "low", nil, "Renames, copy edits and one-file changes."),
    "astra-complex": Preset("astra-6.3", "complex_coding_architecture", "high", "xhigh",
      "Complex coding and architecture. Cheaper than Fable; if it gets stuck, fall back to Fable."),
    "fable-ui": Preset("claude-fable-5-2", "ui_design", "medium", "high", "UI design and mockups over mock data."),
    "fable-unblock": Preset("claude-fable-5-2", "getting_unstuck", "high", nil,
                            "Architecture and unblocking fallback when another model gets stuck."),
    "neon-perf": Preset("neon-4", "coding_performance", "high", nil, "Generic coding and performance optimisation."),
    "luna-research": Preset("luna-6", "research", "low", "medium", "Internet and swarm research."),
    "grok-review": Preset("grok", "review", "medium", "high", "Reviews alongside Sol."),
    "sol-review": Preset("sol-6.2", "review", "xhigh", nil, "Second review seat alongside Grok.")
  ]

  struct Preset {
    let slug: String
    let workType: String
    let effort: String?
    let maxEffort: String?
    let notes: String

    init(_ slug: String, _ workType: String, _ effort: String?, _ maxEffort: String?, _ notes: String) {
      self.slug = slug
      self.workType = workType
      self.effort = effort
      self.maxEffort = maxEffort
      self.notes = notes
    }
  }

  private static let presetNames = [
    "claude-opus-5-5": "Opus 5.5", "sol-6.2": "Sol 6.2", "astra-6.3": "Astra 6.3",
    "claude-fable-5-2": "Fable 5.2", "neon-4": "Neon 4", "luna-6": "Luna 6", "grok": "Grok"
  ]

  static func model(_ row: ChatValue, _ models: [ChatValue]) -> ChatValue? {
    models.first { $0["slug"].text == row["modelSlug"].text }
  }

  static func name(_ row: ChatValue, _ models: [ChatValue]) -> String {
    let slug = row["modelSlug"].text
    let known = model(row, models)?["displayName"].text ?? ""
    return known.isEmpty ? presetNames[slug] ?? slug : known
  }

  static func workType(_ row: ChatValue) -> String {
    row["workTypeKey"] == .null ? row["workTypeCustom"].text
      : devWord("modelPreferences.workTypes", row["workTypeKey"].text)
  }

  static func preset(_ row: ChatValue) -> Preset? { presets[row["presetKey"].text] }

  static func reset(_ row: ChatValue) -> ChatValue {
    guard let preset = preset(row) else { return row }
    return row.devReplacing([
      "editedFromDefault": .flag(false), "modelSlug": .string(preset.slug),
      "workTypeKey": .string(preset.workType), "workTypeCustom": .string(""),
      "effort": preset.effort.map { .string($0) } ?? .null,
      "maxEffort": preset.maxEffort.map { .string($0) } ?? .null, "notes": .string(preset.notes)
    ])
  }

  /// The levels a row asks for that its model no longer offers.
  static func stale(_ row: ChatValue, _ models: [ChatValue]) -> [String] {
    guard let known = model(row, models) else { return [] }
    let offered = known["efforts"].items.map(\.text)
    var result: [String] = []
    for level in [row["effort"].text, row["maxEffort"].text]
    where !level.isEmpty && !offered.contains(level) && !result.contains(level) {
      result.append(level)
    }
    return result
  }

  /// The levels above the chosen one, which alone may be the higher limit.
  static func higher(than effort: String, in efforts: [String]) -> [String] {
    guard let index = efforts.firstIndex(of: effort) else { return [] }
    return Array(efforts.dropFirst(index + 1))
  }

  /// A new model keeps the levels it also offers, and otherwise starts at medium.
  static func efforts(_ row: ChatValue, for offered: [String]) -> [String: ChatValue] {
    guard !offered.isEmpty else { return ["effort": .null, "maxEffort": .null] }
    let current = row["effort"].text
    let effort = offered.contains(current) ? current : offered.contains("medium") ? "medium" : offered[0]
    let limit = row["maxEffort"].text
    return ["effort": .string(effort),
            "maxEffort": higher(than: effort, in: offered).contains(limit) ? .string(limit) : .null]
  }

  private static let vendorPatterns = [
    ("anthropic", "(claude|opus|fable|sonnet|haiku)"), ("openai", "(gpt|codex|astra|sol|luna|o1|o3|o4)"),
    ("google", "(gemini|neon)"), ("xai", "(grok)"), ("muse", "(muse)")
  ]

  /// The vendor a model id names, as `inferDevModelVendor` reads it.
  static func vendor(_ slug: String, _ models: [ChatValue]) -> String {
    if let known = models.first(where: { $0["slug"].text == slug }) { return known["vendor"].text }
    let last = slug.lowercased().split(separator: "/").last.map(String.init) ?? ""
    return vendorPatterns.first {
      last.range(of: "(^|[-_.])\($0.1)($|[-_.\\d])", options: .regularExpression) != nil
    }?.0 ?? "other"
  }

  /// Two or more review seats from one vendor, said under the last of them.
  static func reviewHint(_ rows: [ChatValue], _ models: [ChatValue]) -> (after: String, text: String)? {
    let seats = rows.filter { isComplete($0) && $0["workTypeKey"].text == "review" }
    guard seats.count >= 2, let last = seats.last else { return nil }
    let vendors = seats.map { vendor($0["modelSlug"].text, models) }
    guard let first = vendors.first, vendors.allSatisfy({ $0 == first && $0 != "local" && $0 != "other" })
    else { return nil }
    let name = devWord("modelPreferences.vendors", first)
    let key = seats.count == 2 ? "sameVendorReviewTwo" : "sameVendorReviewMany"
    return (last.id, devText("modelPreferences.warnings." + key, ["vendor": name, "count": String(seats.count)]))
  }
}

import Foundation

/// Words typed about a research and not yet taken by the server.
protocol ResearchDraftContent: Codable {
  var words: [String] { get }
  var isEmpty: Bool { get }
}

/// One file per draft on the person's own shelf, so it goes when their account leaves the device. A draft
/// holding a detected credential is never stored.
struct ResearchDraftStore<Draft: ResearchDraftContent> {
  private let file: URL
  private let user: String

  init(api: ChatAPI, name: String) {
    let key = [api.endpoint.absoluteString, api.userID, api.organizationID, api.teamID, "research", name]
    user = api.userID
    file = PersonStore.item(PersonStore.digest(key.joined(separator: "|")) + ".json", on: .messages, user: user)
  }

  func read() -> Draft? {
    guard let data = try? Data(contentsOf: file) else { return nil }
    return try? JSONDecoder().decode(Draft.self, from: data)
  }

  func save(_ draft: Draft) {
    do {
      if draft.isEmpty || draft.words.contains(where: { !ChatSecretScan.detect($0).isEmpty }) {
        clear()
        return
      }
      try PersonStore.open(file.deletingLastPathComponent(), user: user)
      try JSONEncoder().encode(draft).write(to: file, options: [.atomic, .completeFileProtection])
    } catch {
      // A draft that cannot be written stays on the screen; nothing was sent.
    }
  }

  func clear() {
    if FileManager.default.fileExists(atPath: file.path) { try? FileManager.default.removeItem(at: file) }
  }
}

struct ResearchNewDraft: ResearchDraftContent, Equatable {
  var topic = ""
  var background = ""
  /// The request last sent and its key: an answer that was lost may still have opened the brief.
  var sent = ""
  var actionID = ""

  var words: [String] { [topic, background] }
  var isEmpty: Bool { topic.isEmpty && background.isEmpty && actionID.isEmpty }
}

struct ResearchBriefDraft: ResearchDraftContent, Equatable {
  var reply = ""
  var lastReply: String?
  var pillars: [String]?
  var settings: [String: ChatResearchBriefView.SettingEdit] = [:]

  var words: [String] { [reply, lastReply ?? ""] + (pillars ?? []) }
  var isEmpty: Bool { reply.isEmpty && lastReply == nil && pillars == nil && settings.isEmpty }
}

/// The person's unsent edits laid over a brief DeepWater has since revised (`brief-edits.ts`).
@MainActor enum ResearchRebase {
  private static let labels = [
    ("depth", "How thorough"), ("chapterDepth", "Report detail"), ("reportLength", "Report detail"),
    ("outputLanguage", "Report language"), ("languages", "Source languages"), ("recency", "Sources from"),
    ("searchQuality", "Source search"), ("writingStyle", "Writing style")
  ]

  private static func value(_ setting: ChatValue) -> ChatResearchBriefView.SettingEdit {
    if case .array(let rows) = setting { return .languages(rows.map(\.text)) }
    return .string(setting.text)
  }

  /// What DeepWater changed, in words. What the person's own action carried is theirs, not DeepWater's change.
  static func changed(
    from previous: ChatValue, to next: ChatValue, sentPillars: [String]?,
    sentSettings: [String: ChatResearchBriefView.SettingEdit]
  ) -> [String] {
    var changed: [String] = []
    if (sentPillars ?? previous["pillars"].items.map(\.text)) != next["pillars"].items.map(\.text) {
      changed.append(L("the pillars"))
    }
    for (key, label) in labels {
      var was = value(previous["settings"][key])
      if let sent = sentSettings[key], sent != .release { was = sent }
      guard was != value(next["settings"][key]) else { continue }
      let word = L(label).lowercased(with: chatLocale())
      if !changed.contains(word) { changed.append(word) }
    }
    return changed
  }

  /// Drops the edits that no longer change anything in `brief`.
  static func keep(
    _ brief: ChatValue, pillars: inout [String]?, settings: inout [String: ChatResearchBriefView.SettingEdit]
  ) {
    let cleaned = (pillars ?? []).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    if pillars != nil && cleaned == brief["pillars"].items.map(\.text) { pillars = nil }
    let locked = Set(brief["lockedSettings"].items.map(\.text))
    settings = settings.filter { key, edit in
      if edit == .release { return locked.contains(key) }
      return !locked.contains(key) || value(brief["settings"][key]) != edit
    }
  }
}

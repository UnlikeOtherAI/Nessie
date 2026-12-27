import NessieUI

/// What a row says about its page beyond its name. The same rules live in docs/DocsBadges.kt.
enum DocsBadges {
  /// The words under the title: who else can reach it, and why it is not searchable yet.
  static func details(_ row: ChatValue) -> String {
    docsDetails(row["sharedByLink"].yes ? docsText("badge.sharedByLink") : nil, indexing(row["indexing"]))
  }

  /// The one state worth a mark: indexing that gave up, or a document nobody has published.
  static func accessory(_ row: ChatValue) -> NessieRowAccessory? {
    if row["indexing"]["state"].text == "failed" { return .pill(docsText("indexing.failed"), tone: .warning) }
    guard row["status"].text == "draft" else { return nil }
    if row["latestVersion"]["authorType"].text == "agent" {
      return .pill(docsText("badge.agentDraft"), tone: .accent)
    }
    let kind = row["kind"].text
    guard kind == "document" || kind.isEmpty else { return nil }
    return .pill(docsText("status.draft"), tone: .warning)
  }

  static func failedIndexing(_ row: ChatValue) -> Bool { row["indexing"]["state"].text == "failed" }

  /// Get Info's "Search" line: the row's words, and what a row stays quiet about.
  static func searchSentence(_ state: ChatValue) -> String? {
    switch (state["state"].text, state["reason"].text) {
    case ("indexed", _): return docsText("info.searchable")
    case ("failed", _): return docsText("indexing.failed")
    case ("not_indexed", "draft"): return docsText("info.notIndexedDraft")
    case ("not_indexed", "unsaved"): return docsText("info.notIndexedUnsaved")
    default: return indexing(state)
    }
  }

  /// Quiet for what is searchable, and for a draft, which is indexed when it is published.
  private static func indexing(_ state: ChatValue) -> String? {
    switch state["state"].text {
    case "pending":
      return docsText(state["stage"].text == "extract" ? "indexing.extract" : "indexing.embed")
    case "not_indexed":
      switch state["reason"].text {
      case "unsupported": return docsText("indexing.unsupported")
      case "too_large": return docsText("indexing.tooLarge", ["size": "128 MB"])
      case "empty": return docsText("indexing.empty")
      default: return nil
      }
    default: return nil
    }
  }
}

extension DocsAPI {
  /// Starts indexing again for a page where it gave up.
  static func reindex(_ api: ChatAPI, pageID: String) async throws {
    _ = try await api.get("/api/v1/knowledge/pages/" + ClientsLink.segment(pageID) + "/reindex", "POST", [:])
  }
}

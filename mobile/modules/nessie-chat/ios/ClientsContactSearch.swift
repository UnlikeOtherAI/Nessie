import Foundation

/// Matches and their continuation belong to one submitted search.
struct ContactSearch {
  var text = "" {
    didSet {
      if term != oldValue.trimmingCharacters(in: .whitespacesAndNewlines) { reset() }
    }
  }
  var kind = "person" {
    didSet { if kind != oldValue { reset() } }
  }
  var term: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
  private(set) var rows: [ChatValue] = []
  private(set) var cursor = ""
  private(set) var searched = false

  static func directoryReady(_ page: ChatValue) -> Bool {
    page["scopes"].items.allSatisfy { $0["status"].text == "ready" }
  }

  mutating func reset() {
    rows = []
    cursor = ""
    searched = false
  }

  mutating func append(_ page: [ChatValue], next: String, for query: String, kind: String) {
    guard term == query, self.kind == kind else { return }
    rows += page
    cursor = next
    searched = true
  }
}

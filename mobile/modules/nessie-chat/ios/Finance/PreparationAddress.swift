import Foundation

/// Finance cursor addresses use a zero-based page index and one repeated trail item per preceding cursor.
struct DocumentCursor {
  let stack: [String]
  var cursor: String { stack.last ?? "" }

  static func valid(_ token: String) -> Bool {
    (1...4096).contains(token.utf8.count)
      && token.utf8.allSatisfy { (65...90).contains($0) || (97...122).contains($0)
        || (48...57).contains($0) || $0 == 45 || $0 == 95 }
  }

  init?(_ query: [String: String]) {
    let text = query["page"] ?? "0"
    let trail = query["trail"]?.components(separatedBy: ",") ?? []
    guard let page = Int(text), String(page) == text, (0...10000).contains(page) else { return nil }
    if let cursor = query["cursor"] {
      guard Self.valid(cursor), trail.count == page - 1, trail.allSatisfy(Self.valid) else { return nil }
      stack = trail + [cursor]
    } else {
      guard page == 0, trail.isEmpty else { return nil }
      stack = []
    }
  }

  func address(_ base: String, to next: String?) -> String {
    let updated = next.map { stack + [$0] } ?? Array(stack.dropLast())
    guard let last = updated.last else { return base }
    let separator = base.contains("?") ? "&" : "?"
    return base + separator + "page=" + String(updated.count) + "&cursor=" + last
      + updated.dropLast().map { "&trail=" + $0 }.joined()
  }
}

struct PreparationAddress {
  let kind: String
  let id: String?
  let origin: [String: String]
  let tab: Bool
  let cursor: DocumentCursor
  var root: String { "/finance/live/" + kind + "s/preparations" }
  var inventory: String { tab ? "/finance/live/invoices?tab=prepared" : root }

  init?(path: String, query: [String: String]) {
    let invoices = "/finance/live/invoices"
    let prepared = path == invoices && query["tab"] == "prepared"
    let key = path.hasPrefix("/finance/live/credits/") ? "credit" : "invoice"
    let root = "/finance/live/" + key + "s/preparations"
    guard let paging = DocumentCursor(query) else { return nil }
    kind = key
    tab = prepared
    cursor = paging
    if path.hasPrefix(root + "/") {
      let value = String(path.dropFirst(root.count + 1))
      let keys = ["proposal", "mailProposal", "evidenceProposal"]
      guard UUID(uuidString: value) != nil,
        query.allSatisfy({ $0.key == "entityId" || (keys.contains($0.key) && UUID(uuidString: $0.value) != nil) })
      else { return nil }
      id = value.lowercased()
      origin = [:]
      return
    }
    let field = kind == "invoice" ? "draftId" : "originalInvoiceId"
    let allowed = ["cursor", "page", "trail", "entityId", field] + (prepared ? ["tab"] : [])
    guard path == root || prepared, query.keys.allSatisfy(allowed.contains),
      query[field] == nil || UUID(uuidString: query[field] ?? "") != nil else { return nil }
    id = nil
    origin = query.filter { $0.key == field }
  }
}

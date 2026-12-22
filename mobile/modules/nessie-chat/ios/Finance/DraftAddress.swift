import Foundation

struct DraftAddress {
  static let root = "/finance/live/drafts"
  static let filter = ["authorityBindingId", "nativeObjectId", "nativeRecordId"]
  let id: String?

  init?(path: String, params: [String: String]) {
    if path.hasPrefix(Self.root + "/") {
      let value = String(path.dropFirst(Self.root.count + 1))
      guard UUID(uuidString: value) != nil, params.keys.allSatisfy({ ["entityId", "tab", "proposal"].contains($0) }),
        params["proposal"] == nil || UUID(uuidString: params["proposal"] ?? "") != nil,
        ["parties", "document", "lines", "files"].contains(params["tab"] ?? "parties") else { return nil }
      id = value.lowercased()
      return
    }
    let tab = path == "/finance/live/invoices" && params["tab"] == "drafts"
    let allowed = ["entityId", "limit", "afterId", "trail"] + (tab ? ["tab"] : Self.filter)
    let limit = params["limit"] ?? "25"
    guard path == Self.root || tab, params.keys.allSatisfy(allowed.contains),
      let size = Int(limit), String(size) == limit, (1...100).contains(size) else { return nil }
    if Self.filter.contains(where: { params[$0] != nil }) {
      guard UUID(uuidString: params["authorityBindingId"] ?? "") != nil,
        Self.filter.dropFirst().allSatisfy({ CustomerAddress.valid(params[$0] ?? "") }) else { return nil }
    }
    if let after = params["afterId"], UUID(uuidString: after) == nil { return nil }
    if let trail = params["trail"] {
      let ids = trail.components(separatedBy: ",")
      guard ids.last == params["afterId"], ids.allSatisfy({ UUID(uuidString: $0) != nil }) else { return nil }
    }
    id = nil
  }
}

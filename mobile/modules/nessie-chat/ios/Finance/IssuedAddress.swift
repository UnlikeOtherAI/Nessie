import Foundation

struct IssuedAddress {
  static let sizes = [10, 25, 50, 100]
  static let boundaryKeys = ["throughSequence", "knownThrough", "effectiveThrough"]
  let kind: String
  let id: String?
  let cursor: DocumentCursor
  let client: [String: String]?
  let bounds: [String: String]
  let size: Int?
  var root: String { "/finance/live/" + kind + "s" }
  var live: Bool { bounds.isEmpty }

  init?(path: String, query: [String: String]) {
    let kind = path.hasPrefix("/finance/live/credits") ? "credit" : "invoice"
    let root = "/finance/live/" + kind + "s"
    guard path == root || path.hasPrefix(root + "/"), let cursor = DocumentCursor(query),
      Self.boundaryKeys.allSatisfy({ key in query[key].map { Self.valid(key, $0) } ?? true }) else { return nil }
    self.kind = kind
    self.cursor = cursor
    bounds = query.filter { Self.boundaryKeys.contains($0.key) }
    let common = Self.boundaryKeys + ["entityId"]
    if path != root {
      let id = String(path.dropFirst(root.count + 1))
      let approvals = kind == "invoice" ? ["proposal", "debtProposal"] : ["debtProposal"]
      guard UUID(uuidString: id) != nil, query.allSatisfy({ key, value in
        common.contains(key) || (approvals.contains(key) && UUID(uuidString: value) != nil)
      }) else { return nil }
      self.id = id.lowercased()
      client = nil
      size = nil
      return
    }
    let allowed = common + ["client", "page", "cursor", "trail", "limit"] + (kind == "invoice" ? ["tab"] : [])
    guard query.keys.allSatisfy(allowed.contains), (query["tab"] ?? "issued") == "issued" else { return nil }
    if let text = query["client"] {
      guard let value = Self.reference(text) else { return nil }
      client = value
    } else { client = nil }
    if let raw = query["limit"] {
      guard let value = Int(raw), Self.sizes.contains(value), String(value) == raw else { return nil }
      size = value
    } else { size = nil }
    id = nil
  }

  static func valid(_ key: String, _ text: String) -> Bool {
    if key == "throughSequence" { return text == "0" || FinanceCommitment.sequence(text) }
    return text.utf8.count == 24 && LedgerAddress.day(String(text.prefix(10)))
      && text.suffix(14).range(of: #"\AT([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z\z"#,
                               options: .regularExpression) != nil
  }

  static func reference(_ text: String) -> [String: String]? {
    guard let value = try? JSONDecoder().decode([String: String].self, from: Data(text.utf8)),
      value.count == 6, UUID(uuidString: value["organizationId"] ?? "") != nil,
      CustomerAddress(reference: value) != nil else { return nil }
    return value
  }
}

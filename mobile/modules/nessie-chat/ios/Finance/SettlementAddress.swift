import Foundation

struct SettlementAddress {
  static let root = "/finance/live/settlements"
  static let fields = ["settlementThrough", "settlementKnown", "settlementEffective"]
  let id: String?
  let trail: [String]
  let bounds: [String: String]
  let client: [String: String]?

  init?(path: String, query: [String: String]) {
    if path.hasPrefix(Self.root + "/") {
      let id = String(path.dropFirst(Self.root.count + 1)).lowercased()
      guard UUID(uuidString: id) != nil, query.keys.allSatisfy({ $0 == "entityId" }) else { return nil }
      self.id = id
      client = nil
      trail = []
      bounds = [:]
      return
    }
    let proposals = ["proposal", "applicationProposal"]
    let allowed = Self.fields + proposals + ["entityId", "client", "settlementTrail"]
    guard path == Self.root, query.keys.allSatisfy(allowed.contains),
      proposals.allSatisfy({ query[$0].map { UUID(uuidString: $0) != nil } ?? true }) else { return nil }
    id = nil
    if let raw = query["client"] {
      guard let client = IssuedAddress.reference(raw) else { return nil }
      self.client = client
    } else { client = nil }
    let raw = query["settlementTrail"] ?? "[]"
    guard let items = try? JSONDecoder().decode([String].self, from: Data(raw.utf8)),
      items.count <= 256, items.allSatisfy({ (1...4096).contains($0.utf16.count) }) else { return nil }
    trail = items
    var snapshot = [String: String]()
    for (field, key) in zip(Self.fields, IssuedAddress.boundaryKeys) {
      if let value = query[field] {
        guard IssuedAddress.valid(key, value) else { return nil }
        snapshot[key] = value
      }
    }
    guard snapshot.count == 3 || (snapshot.isEmpty && trail.isEmpty) else { return nil }
    bounds = snapshot
  }

  static func filters(client: String?, page: [String] = [], point: [String: String] = [:]) -> [String: String]? {
    var query = [String: String]()
    query["client"] = client
    if !point.isEmpty {
      guard page.count <= 256, let data = try? JSONEncoder().encode(page),
        let raw = String(data: data, encoding: .utf8) else { return nil }
      query["settlementTrail"] = raw
      for (field, key) in zip(fields, IssuedAddress.boundaryKeys) { query[field] = point[key] }
    }
    return query
  }
}

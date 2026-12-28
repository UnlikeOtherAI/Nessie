import Foundation

struct RecordsAddress {
  let path: String
  let parts: [String]
  private(set) var query: [URLQueryItem]

  init(_ route: String) {
    var url = URLComponents(string: route)
    // URLSearchParams writes spaces as + and a literal + as %2B.
    if let query = url?.percentEncodedQuery {
      url?.percentEncodedQuery = query.replacingOccurrences(of: "+", with: "%20")
    }
    path = url?.percentEncodedPath ?? ""
    parts = path.split(separator: "/").map { String($0).removingPercentEncoding ?? "" }
    query = url?.queryItems ?? []
  }

  subscript(_ n: Int) -> String { parts.indices.contains(n) ? parts[n] : "" }
  subscript(_ key: String) -> String { query.first { $0.name == key }?.value ?? "" }

  /// A reference picker reads one team. Only a ready scope can confirm no matches.
  static func pickerReady(_ statuses: [String]) -> Bool {
    !statuses.isEmpty && statuses.allSatisfy { $0 == "ready" }
  }

  /// A directory can return HTTP 200 with a failed CRM scope and no rows.
  func directoryMessages(
    statuses: [String], canConfigure: Bool, hasRecords: Bool, emptyKey: String
  ) -> [String] {
    let setupErrors = ["CRM_MODEL_UNCONFIGURED", "CRM_MAPPING_INVALID", "CRM_MODEL_CONFLICT"]
    var seen = Set<String>()
    let errors = statuses.filter { $0 != "ready" && seen.insert($0).inserted }.map { code in
      !canConfigure && setupErrors.contains(code) ? "fields.memberErrors." + code : "fields.errors." + code
    }
    guard errors.isEmpty, !hasRecords else { return errors }
    if !self["q"].trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return ["profiles.noMatch"] }
    return [self["state"] == "deleted" ? "recordLifecycle.empty" : emptyKey]
  }

  func updating(_ values: [String: String], removing: [String] = [], append: [URLQueryItem] = []) -> String {
    var items = query.filter { values[$0.name] == nil && !removing.contains($0.name) }
    for (key, value) in values.sorted(by: { $0.key < $1.key }) where !value.isEmpty {
      items.append(URLQueryItem(name: key, value: value))
    }
    items.append(contentsOf: append)
    guard !items.isEmpty else { return path }
    var url = URLComponents()
    url.queryItems = items
    return path + "?" + (url.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
  }

  func section(_ value: String, default first: String) -> String {
    updating(["section":value == first ? "" : value], removing: ["relationship","entry"] +
      ["","related_","reference_"].flatMap { prefix in
        ["page","scope","cursor","direction","trail"].map { prefix + $0 }
      })
  }

  static func formEncoded(_ value: String) -> String {
    // WHATWG application/x-www-form-urlencoded, used inside the tasks scope.
    let safe = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789*-._")
    return (value.addingPercentEncoding(withAllowedCharacters: safe) ?? "").replacingOccurrences(of: "%20", with: "+")
  }
}

// One forward-only cursor walk, compatible with the web cursor-trail parameters.
// Every URL edit preserves sibling lists, route-specific flags and repeated keys.
struct RecordsPaging {
  let address: RecordsAddress
  let prefix: String
  let scope: String
  var legacyTeamLink = false
  private func key(_ name: String) -> String { prefix + name }
  private var matches: Bool {
    address[key("scope")] == scope || (legacyTeamLink && address[key("scope")].isEmpty)
  }
  private var trail: [String] {
    guard matches else { return [] }
    return address.query.filter { $0.name == key("trail") }.compactMap(\.value)
  }
  var cursor: String { matches ? address[key("cursor")] : "" }
  var page: Int { matches ? max(0, Int(address[key("page")]) ?? 0) : 0 }
  var limit: Int {
    let n = Int(address[key("limit")]) ?? 25
    return [10,25,50,100].contains(n) ? n : 25
  }
  private var positionKeys: [String] { ["page","cursor","trail","direction","scope"].map(key) }
  func filtering(_ changes: [String: String]) -> String {
    address.updating(changes, removing: positionKeys)
  }
  func resizing(_ n: Int) -> String {
    filtering([key("limit"):String(n), key("scope"):scope])
  }
  func forward(_ next: String) -> String {
    let previous = trail + (cursor.isEmpty ? [] : [cursor])
    return address.updating([key("cursor"):next, key("page"):String(min(page, Int.max - 1) + 1), key("scope"):scope],
      removing: positionKeys, append: previous.map { URLQueryItem(name: key("trail"), value: $0) })
  }
  func backward() -> String {
    guard page > 1, trail.count == page - 1, let before = trail.last, !before.isEmpty else { return filtering([:]) }
    return address.updating([key("cursor"):before, key("page"):String(page - 1), key("scope"):scope],
      removing: positionKeys, append: trail.dropLast().map { URLQueryItem(name: key("trail"), value: $0) })
  }
}

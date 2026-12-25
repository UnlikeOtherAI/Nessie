import Foundation

/// The saved order of a person's mailboxes, the same preference the web's Clients menu
/// keeps under `clients.mailbox-order` (useMailboxOrder.ts). The storage key carries the
/// API origin, person, organisation and team exactly like the web's scoped content key,
/// so an order saved on the web applies in the app and the other way round.
enum ClientsMailboxOrder {
  private static let storageKey = "clients.mailbox-order"

  /// `nessie.content.v1:<identity>:clients.mailbox-order`, the web's scopedContentStorageKey.
  static func preferenceKey(api: ChatAPI) -> String {
    preferenceKey([api.endpoint.absoluteString, api.userID, api.organizationID, api.teamID])
  }

  /// `scope` is the API origin, then the person, organisation and team.
  private static func preferenceKey(_ scope: [String]) -> String {
    var identity = scope
    if let origin = identity.first {
      identity[0] = origin.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
    }
    let json = (try? JSONSerialization.data(withJSONObject: identity)).flatMap {
      String(data: $0, encoding: .utf8)
    } ?? "[]"
    var allowed = CharacterSet.alphanumerics
    allowed.insert(charactersIn: "-._~")
    let encoded = json.addingPercentEncoding(withAllowedCharacters: allowed) ?? json
    return "nessie.content.v1:" + encoded + ":" + storageKey
  }

  /// The saved ids, unique, in the order the person left them. Absent or malformed reads as empty.
  static func saved(api: ChatAPI) -> [String] {
    saved(key: preferenceKey(api: api))
  }

  /// The same order for the Clients list, which the app core draws and which holds no `ChatAPI`.
  static func saved(scope: [String]) -> [String] {
    saved(key: preferenceKey(scope))
  }

  private static func saved(key: String) -> [String] {
    guard let raw = UserDefaults.standard.string(forKey: key),
      let data = raw.data(using: .utf8),
      let list = try? JSONSerialization.jsonObject(with: data) as? [Any] else { return [] }
    var seen = Set<String>()
    return list.compactMap { $0 as? String }.filter { seen.insert($0).inserted }
  }

  /// Persists a new order for this person and team; the Clients menu writes, the Mail screens read.
  static func save(scope: [String], ids: [String]) {
    var seen = Set<String>()
    let unique = ids.filter { seen.insert($0).inserted }
    guard let data = try? JSONSerialization.data(withJSONObject: unique),
      let raw = String(data: data, encoding: .utf8) else { return }
    UserDefaults.standard.set(raw, forKey: preferenceKey(scope))
  }

  /// The web's `mailboxOrderId`: source and id together name one mailbox.
  static func orderID(_ mailbox: ChatValue) -> String {
    "mailbox:" + mailbox["source"].text + ":" + mailbox.id
  }

  /// Saved positions reorder only known rows; new rows follow in the default order and the
  /// default order is the web's: addresses by domain, then local part.
  static func apply(_ mailboxes: [ChatValue], api: ChatAPI) -> [ChatValue] {
    let positions = Dictionary(uniqueKeysWithValues: saved(api: api).enumerated().map { ($0.element, $0.offset) })
    return mailboxes.sorted { left, right in
      let a = positions[orderID(left)] ?? Int.max
      let b = positions[orderID(right)] ?? Int.max
      if a != b { return a < b }
      if compareNames(address(left), address(right)) { return true }
      return !compareNames(address(right), address(left)) && orderID(left) < orderID(right)
    }
  }

  private static func address(_ mailbox: ChatValue) -> String {
    mailbox["address"].text.isEmpty ? mailbox.label : mailbox["address"].text
  }

  /// compareClientsNames: email addresses sort by domain, then local part; names sort alphabetically.
  private static func compareNames(_ left: String, _ right: String) -> Bool {
    func parts(_ value: String) -> (String, String) {
      let trimmed = value.trimmingCharacters(in: .whitespaces).lowercased()
      guard let at = trimmed.lastIndex(of: "@") else { return (trimmed, "") }
      return (String(trimmed[trimmed.index(after: at)...]), String(trimmed[..<at]))
    }
    let (ld, ln) = parts(left)
    let (rd, rn) = parts(right)
    if ld != rd { return ld.localizedStandardCompare(rd) == .orderedAscending }
    return ln.localizedStandardCompare(rn) == .orderedAscending
  }
}

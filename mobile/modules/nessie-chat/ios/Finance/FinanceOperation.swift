import CryptoKit
import Foundation

/// The digest binds a retry to the exact command and selected team. Only the
/// request ID is persisted. Reads never submit or replay a write.
private actor FinanceRequestKeys {
  static let shared = FinanceRequestKeys()

  // A lookup removes only the reminder. It never invalidates the request ID used on retries.
  func outstanding(_ scope: String) -> [String] {
    (UserDefaults.standard.stringArray(forKey: scope) ?? []).filter { UUID(uuidString: $0) != nil }
  }

  func mark(_ scope: String, _ key: String, pending: Bool) {
    var keys = Set(outstanding(scope))
    if pending { keys.insert(key) } else { keys.remove(key) }
    if keys.isEmpty {
      UserDefaults.standard.removeObject(forKey: scope)
    } else { UserDefaults.standard.set(keys.sorted(), forKey: scope) }
  }

  struct Reservation {
    let file: URL
    let key: String
    let fresh: Bool
  }

  func reserve(_ input: Data, user: String) throws -> Reservation {
    let hash = SHA256.hash(data: input).map { String(format: "%02x", $0) }.joined()
    let file = PersonStore.item(hash, on: .financeOperations, user: user)
    let manager = FileManager.default
    if manager.fileExists(atPath: file.path) {
      let key = try String(contentsOf: file, encoding: .utf8)
      guard UUID(uuidString: key) != nil else { throw CocoaError(.fileReadCorruptFile) }
      return Reservation(file: file, key: key, fresh: false)
    }
    try PersonStore.open(file.deletingLastPathComponent(), user: user)
    let key = UUID().uuidString.lowercased()
    try Data(key.utf8).write(to: file, options: [.atomic, .completeFileProtection])
    return Reservation(file: file, key: key, fresh: true)
  }

  func acknowledge(_ file: URL, _ key: String) {
    if (try? String(contentsOf: file, encoding: .utf8)) == key { try? FileManager.default.removeItem(at: file) }
  }
}

extension FinanceSession {
  // A reminder is looked up in the books of the business it was sent for.
  private func cashScope(_ business: String?) -> String {
    let fields = [api.endpoint.absoluteString, api.organizationID, api.teamID, api.userID]
      + [business].compactMap { $0 }
    let data = Data(fields.joined(separator: "\u{0}").utf8)
    let team = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    return PersonStore.key("finance.unconfirmed." + team, user: api.userID, earlier: "finance.pending." + team)
  }

  // Reminders saved before the default business was named carry none, and were sent to the default.
  private var cashScopes: [String] {
    let named = cashScope(business)
    guard let business, business == FinanceBusiness.teamDefault(self) else { return [named] }
    return [named, cashScope(nil)]
  }

  func resolveCash(_ key: String) async {
    for scope in cashScopes { await FinanceRequestKeys.shared.mark(scope, key, pending: false) }
  }

  func outstandingCash() async -> [String] {
    var keys = [String]()
    for scope in cashScopes { keys += await FinanceRequestKeys.shared.outstanding(scope) }
    return keys
  }

  @MainActor func submit(
    _ path: String, command: [String: Any], current: () -> Bool,
    reserved: (String) -> Void = { _ in }, accept: (ChatValue) -> Bool
  ) async throws -> ChatValue {
    let business = self.business
    let address = FinanceBookPath.named(path, business)
    var scope: [Any] = [api.endpoint.absoluteString, api.organizationID, api.teamID, api.userID, path, command]
    if address != path, let business { scope.append(business) }
    let input = try JSONSerialization.data(withJSONObject: scope, options: [.sortedKeys])
    let reservation = try await FinanceRequestKeys.shared.reserve(input, user: api.userID)
    let key = reservation.key
    let recoverable = path == "cash" || path.hasPrefix("cash/") || path.hasPrefix("payables")
    let reminder = cashScope(business)
    guard active, current(), !Task.isCancelled else { throw CancellationError() }
    if recoverable { await FinanceRequestKeys.shared.mark(reminder, key, pending: true) }
    guard active, current(), !Task.isCancelled else { throw CancellationError() }
    reserved(key)
    let response: ChatValue
    do {
      response = try await api.get("/api/v1/finance/" + address, "POST", ["key": key, "command": command])
    } catch {
      if recoverable && reservation.fresh && (error as? ChatFailure)?.refusedDefinitively == true {
        await FinanceRequestKeys.shared.mark(reminder, key, pending: false)
      }
      throw error
    }
    guard active, response["key"].text == key, accept(response) else { throw URLError(.badServerResponse) }
    if recoverable { await FinanceRequestKeys.shared.mark(reminder, key, pending: false) }
    await FinanceRequestKeys.shared.acknowledge(reservation.file, key)
    return response
  }
}

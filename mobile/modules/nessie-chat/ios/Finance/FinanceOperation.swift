import CryptoKit
import Foundation

/// The digest binds a retry to the exact command and selected team. Only the
/// request ID is persisted. Reads never submit or replay a write.
private actor FinanceRequestKeys {
  static let shared = FinanceRequestKeys()
  private let root = URL.applicationSupportDirectory.appending(path: "NessieFinanceOperations",
                                                               directoryHint: .isDirectory)

  func reserve(_ input: Data) throws -> (URL, String) {
    let hash = SHA256.hash(data: input).map { String(format: "%02x", $0) }.joined()
    let file = root.appending(path: hash)
    let manager = FileManager.default
    if manager.fileExists(atPath: file.path) {
      let key = try String(contentsOf: file, encoding: .utf8)
      guard UUID(uuidString: key) != nil else { throw CocoaError(.fileReadCorruptFile) }
      return (file, key)
    }
    try manager.createDirectory(at: root, withIntermediateDirectories: true)
    var directory = root
    var flags = URLResourceValues()
    flags.isExcludedFromBackup = true
    try directory.setResourceValues(flags)
    let key = UUID().uuidString.lowercased()
    try Data(key.utf8).write(to: file, options: [.atomic, .completeFileProtection])
    return (file, key)
  }

  func acknowledge(_ file: URL, _ key: String) {
    if (try? String(contentsOf: file, encoding: .utf8)) == key { try? FileManager.default.removeItem(at: file) }
  }
}

extension FinanceSession {
  @MainActor func submit(
    _ path: String, command: [String: Any], current: () -> Bool, accept: (ChatValue) -> Bool
  ) async throws -> ChatValue {
    let scope: [Any] = [api.endpoint.absoluteString, api.organizationID, api.teamID, api.userID, path, command]
    let input = try JSONSerialization.data(withJSONObject: scope, options: [.sortedKeys])
    let (file, key) = try await FinanceRequestKeys.shared.reserve(input)
    guard active, current(), !Task.isCancelled else { throw CancellationError() }
    let response = try await api.get("/api/v1/finance/" + path, "POST", ["key": key, "command": command])
    guard active, response["key"].text == key, accept(response) else { throw URLError(.badServerResponse) }
    await FinanceRequestKeys.shared.acknowledge(file, key)
    return response
  }
}

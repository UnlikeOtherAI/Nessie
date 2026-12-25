import Foundation

extension ChatAPI {
  /// A write the server applies only while the record is still at `revision`. Answers its `data`.
  func docsFenced(_ path: String, _ method: String, _ body: [String: Any], revision: Int) async throws -> ChatValue {
    try await get(path, method, body, headers: ["If-Match": "\"\(revision)\""])
  }
}

/// An API path with its query, encoded. Empty values are left out.
func docsQuery(_ path: String, _ values: [String: String]) -> String {
  var parts = URLComponents()
  parts.percentEncodedPath = path
  let items = values.filter { !$0.value.isEmpty }.sorted { $0.key < $1.key }
  parts.queryItems = items.isEmpty ? nil : items.map { URLQueryItem(name: $0.key, value: $0.value) }
  // A literal plus is read back as a space, so it travels encoded.
  return (parts.string ?? path).replacingOccurrences(of: "+", with: "%2B")
}

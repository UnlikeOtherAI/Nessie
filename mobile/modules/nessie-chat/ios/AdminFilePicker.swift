import Foundation

/// Bounded reader for user-picked security-scoped files across native Admin screens.
enum AdminFilePicker {
  nonisolated static func read(_ url: URL, limit: Int) async throws -> Data {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    let file = try FileHandle(forReadingFrom: url)
    defer { try? file.close() }
    guard let data = try file.read(upToCount: limit + 1), data.count <= limit else {
      throw CocoaError(.fileReadTooLarge)
    }
    return data
  }
}

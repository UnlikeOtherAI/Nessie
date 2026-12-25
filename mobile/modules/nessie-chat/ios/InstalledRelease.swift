import Foundation

/// The app bundle owns public text. Never persist the private News response.
struct InstalledRelease {
  let version: String
  let build: String
  let notes: [ChatValue]

  static func muteKey(_ user: String) -> String { "nessie.release-notes.muted." + user }

  // One decision across the phone stack and both iPad columns. Remember IDs
  // rather than a date so backdated entries and skipped versions work too.
  @MainActor
  func claim(user: String, defaults: UserDefaults = .standard) -> [ChatValue] {
    guard !user.isEmpty, !version.isEmpty, !build.isEmpty, !notes.isEmpty else { return [] }
    let key = "nessie.release-notes.seen." + user
    let previous = defaults.dictionary(forKey: key)
    let installed = version + "/" + build
    guard previous?["build"] as? String != installed else { return [] }
    let seen = Set(previous?["ids"] as? [String] ?? [])
    defaults.set(["build": installed, "ids": notes.map(\.id)] as [String: Any], forKey: key)
    if defaults.bool(forKey: Self.muteKey(user)) { return [] }
    return previous == nil ? Array(notes.prefix(10)) : notes.filter { !seen.contains($0.id) }
  }
}

import Foundation

@MainActor
func checkUpdates() {
  let domain = "release-notes-test." + UUID().uuidString
  let defaults = UserDefaults(suiteName: domain)!
  defer { defaults.removePersistentDomain(forName: domain) }
  func release(_ build: String, _ ids: [String], version: String = "1.0") -> InstalledRelease {
    InstalledRelease(version: version, build: build, notes: ids.map { .object(["id": .string($0)]) })
  }
  let initial = release("1", (1...15).map(String.init))
  precondition(initial.claim(user: "", defaults: defaults).isEmpty)
  precondition(initial.claim(user: "reader", defaults: defaults).count == 10)
  precondition(initial.claim(user: "reader", defaults: defaults).isEmpty)
  precondition(initial.claim(user: "another", defaults: defaults).count == 10)
  let skipped = release("3", ["16", "15", "14", "backdated"])
  precondition(skipped.claim(user: "reader", defaults: defaults).map(\.id) == ["16", "backdated"])
  precondition(release("4", ["16"]).claim(user: "reader", defaults: defaults).isEmpty)
  let key = InstalledRelease.muteKey("reader")
  defaults.set(true, forKey: key)
  let muted = release("5", ["17", "16"])
  precondition(muted.claim(user: "reader", defaults: defaults).isEmpty)
  precondition(muted.claim(user: "another", defaults: defaults).count == 2)
  defaults.set(false, forKey: key)
  let newVersion = release("5", ["18", "17", "16"], version: "2.0")
  precondition(newVersion.claim(user: "reader", defaults: defaults).map(\.id) == ["18"])
  print("Installed release checks passed")
}

MainActor.assumeIsolated { checkUpdates() }

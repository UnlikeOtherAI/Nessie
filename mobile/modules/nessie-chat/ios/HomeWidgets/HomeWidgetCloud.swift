import Foundation

/// The person's own iCloud: their widgets' designs, for their other iPhones and iPads. It uses the private container
/// the app already has. Nothing a widget reads is ever written here.
actor HomeWidgetCloud {
  struct Exchange {
    /// False when this device is signed out of iCloud or has it off for Nessie.
    var isAvailable = false
    var changed = false
  }

  private static let container = "iCloud.com.unlikeotherai.dictation"
  /// How long a device that was away still hears that a widget was deleted.
  private static let memory: TimeInterval = 180 * 24 * 60 * 60
  private let manager = FileManager.default

  /// Nil without iCloud. The first call may wait while iOS prepares the container.
  func folder() -> URL? {
    guard manager.ubiquityIdentityToken != nil,
      let root = manager.url(forUbiquityContainerIdentifier: Self.container) else { return nil }
    let folder = root.appendingPathComponent("HomeWidgets", isDirectory: true)
    try? manager.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder
  }

  /// Takes over what is newer there and sends what is newer here. The later change of a widget wins.
  func exchange(_ store: HomeWidgetStore, user: String) -> Exchange {
    guard let folder = folder() else { return Exchange() }
    var result = Exchange(isAvailable: true)
    var there: Set<String> = []
    for file in files(in: folder) where file.pathExtension == "json" {
      there.insert(file.deletingPathExtension().lastPathComponent)
      guard isHere(file), let record = newest(of: file), record.userID == user else { continue }
      let own = store.record(record.id)
      if let own, own.updatedAt >= record.updatedAt {
        if own.updatedAt > record.updatedAt { send(own, store, to: folder, replacing: record.picture) }
      } else if take(record, store, from: folder) {
        result.changed = true
      }
    }
    for record in store.all() where record.userID == user && !there.contains(record.id) {
      send(record, store, to: folder, replacing: nil)
    }
    forgetDeleted(store, user: user, in: folder)
    store.removeUnusedPictures(keeping: Set(store.all().compactMap(\.picture)))
    return result
  }

  /// A file iCloud has not brought yet is listed under a name of its own.
  private func files(in folder: URL) -> [URL] {
    let listed = (try? manager.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
    return listed.map { file in
      let name = file.lastPathComponent
      guard name.hasPrefix("."), name.hasSuffix(".icloud") else { return file }
      return folder.appendingPathComponent(String(name.dropFirst().dropLast(".icloud".count)))
    }
  }

  /// True when the newest version is on this device. Otherwise it is asked for, and the exchange comes again.
  private func isHere(_ file: URL) -> Bool {
    let values = try? file.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey])
    let status = values?.ubiquitousItemDownloadingStatus
    if status == .current || (status == nil && manager.fileExists(atPath: file.path)) { return true }
    try? manager.startDownloadingUbiquitousItem(at: file)
    return false
  }

  /// Two devices may have changed a widget while neither was online.
  private func newest(of file: URL) -> HomeWidgetRecord? {
    let others = NSFileVersion.unresolvedConflictVersionsOfItem(at: file) ?? []
    let all = [read(file)] + others.map { try? Data(contentsOf: $0.url) }
    let newest = all.compactMap { $0.flatMap(HomeWidgetRecord.init) }.max { $0.updatedAt < $1.updatedAt }
    if !others.isEmpty, let data = newest?.data, write(data, to: file) {
      for version in others { version.isResolved = true }
      try? NSFileVersion.removeOtherVersionsOfItem(at: file)
    }
    return newest
  }

  private func take(_ record: HomeWidgetRecord, _ store: HomeWidgetStore, from folder: URL) -> Bool {
    if let picture = record.picture, !manager.fileExists(atPath: store.file(picture, "jpg").path) {
      let file = folder.appendingPathComponent(picture).appendingPathExtension("jpg")
      guard isHere(file), let data = read(file), (try? store.savePicture(data, name: picture)) != nil
      else { return false }
    }
    return (try? store.save(record)) != nil
  }

  private func send(_ record: HomeWidgetRecord, _ store: HomeWidgetStore, to folder: URL, replacing earlier: String?) {
    func place(_ picture: String) -> URL { folder.appendingPathComponent(picture).appendingPathExtension("jpg") }
    // The picture goes first, so no device reads a design whose picture is nowhere.
    if let picture = record.picture, !manager.fileExists(atPath: place(picture).path) {
      guard let data = try? Data(contentsOf: store.file(picture, "jpg")), write(data, to: place(picture))
      else { return }
    }
    guard let data = record.data,
      write(data, to: folder.appendingPathComponent(record.id).appendingPathExtension("json")) else { return }
    if let earlier, earlier != record.picture { remove(place(earlier)) }
  }

  private func forgetDeleted(_ store: HomeWidgetStore, user: String, in folder: URL) {
    for record in store.all()
    where record.userID == user && record.design == nil && -record.updatedAt.timeIntervalSinceNow > Self.memory {
      remove(folder.appendingPathComponent(record.id).appendingPathExtension("json"))
      try? manager.removeItem(at: store.file(record.id, "json"))
    }
  }

  // MARK: Files other devices write too

  private func read(_ file: URL) -> Data? {
    var data: Data?
    NSFileCoordinator().coordinate(readingItemAt: file, error: nil) { data = try? Data(contentsOf: $0) }
    return data
  }

  private func write(_ data: Data, to file: URL) -> Bool {
    var written = false
    NSFileCoordinator().coordinate(writingItemAt: file, options: .forReplacing, error: nil) {
      written = (try? data.write(to: $0, options: .atomic)) != nil
    }
    return written
  }

  private func remove(_ file: URL) {
    NSFileCoordinator().coordinate(writingItemAt: file, options: .forDeleting, error: nil) {
      try? manager.removeItem(at: $0)
    }
  }
}

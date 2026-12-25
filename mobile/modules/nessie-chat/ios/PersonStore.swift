import CryptoKit
import Foundation

/// Everything a person leaves on this device outside their session: what they wrote and did not send, and what the
/// server has not confirmed. One folder per person holds the files. How they like their lists stays in the app's
/// defaults, under a key that names them. So one call takes all of it away and the device's other accounts keep
/// theirs. `scripts/lint-person-stores.mjs` fails when something is kept in a place that is on neither list.
enum PersonStore {
  /// One kind of file. Its name is also the folder an earlier version of the app kept that kind in, for everybody.
  enum Shelf: String, CaseIterable {
    case messages = "NessieChatDrafts"
    case documents = "NessieDocDrafts"
    case records = "CRMFormRecovery"
    case tickets = "NessieTicketDrafts"
    case mail = "ConnectedMail"
    case inbox = "ClientsInboxPending"
    case financeOperations = "NessieFinanceOperations"
    case receipts = "NessieExpenseDrafts"
    case invoices = "NessieInvoiceDrafts"
  }

  /// The person has left. A screen that closes after them has nothing to write any more.
  struct PersonLeft: Error {}

  /// The two folders of the app this works in. A check gives it folders of its own.
  struct Places {
    let support: URL
    let passing: URL
  }

  static var places = Places(
    support: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0],
    passing: FileManager.default.temporaryDirectory)

  /// Keys of earlier versions that do not say whose they are.
  private static let unnamedKeys = [
    "nessie.browserPip", "nessie.tables.grid-layout.", "ticket-shortlist:", "finance.pending.", "Nessie.mail.send.",
  ]
  private static let lock = NSLock()
  private static var departed: Set<String> = []

  static func digest(_ value: String) -> String {
    SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  /// A file or a folder of this person's. What an earlier version kept of it for everybody moves in here first.
  static func item(_ name: String, on shelf: Shelf, user: String) -> URL {
    let place = folder(user).appendingPathComponent(shelf.rawValue, isDirectory: true)
    let item = place.appendingPathComponent(name)
    let earlier = places.support.appendingPathComponent(shelf.rawValue, isDirectory: true).appendingPathComponent(name)
    let manager = FileManager.default
    if manager.fileExists(atPath: earlier.path), !manager.fileExists(atPath: item.path) {
      // Without the move the old file stays unread, as after a new installation. `forget` removes it.
      try? open(place, user: user)
      try? manager.moveItem(at: earlier, to: item)
    }
    return item
  }

  /// Call it before every write, with the folder that is written to. The files stay out of backups.
  static func open(_ place: URL, user: String) throws {
    guard isHere(user) else { throw PersonLeft() }
    try FileManager.default.createDirectory(
      at: place, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete])
    var excluded = URLResourceValues()
    excluded.isExcludedFromBackup = true
    var root = people
    try root.setResourceValues(excluded)
  }

  /// The defaults key of something this person chose. What an earlier version kept under `earlier` moves to it.
  static func key(_ name: String, user: String, earlier: String? = nil) -> String {
    let key = "nessie.person." + user + "." + name
    let defaults = UserDefaults.standard
    if let earlier, let kept = defaults.object(forKey: earlier) {
      if defaults.object(forKey: key) == nil { defaults.set(kept, forKey: key) }
      defaults.removeObject(forKey: earlier)
    }
    return key
  }

  /// One of this person's screens may read.
  static func arrived(_ user: String) {
    lock.lock()
    defer { lock.unlock() }
    departed.remove(user)
  }

  /// The person has left this device. Whose an earlier version's files are cannot be told, so those go as well.
  static func forget(_ user: String) throws {
    guard !user.isEmpty else { return }
    leave(user)
    let defaults = UserDefaults.standard
    for key in defaults.dictionaryRepresentation().keys
    where key.contains(user) || unnamedKeys.contains(where: key.hasPrefix) {
      defaults.removeObject(forKey: key)
    }
    URLCache.shared.removeAllCachedResponses()
    let manager = FileManager.default
    let earlier = Shelf.allCases.map { places.support.appendingPathComponent($0.rawValue, isDirectory: true) }
    // Attachments that were opened, recordings and uploads on their way. Nothing in there is read again.
    let passing = try manager.contentsOfDirectory(at: places.passing, includingPropertiesForKeys: nil)
    // One that cannot go does not keep the rest.
    var failure: Error?
    for place in [folder(user)] + earlier + passing where manager.fileExists(atPath: place.path) {
      do { try manager.removeItem(at: place) } catch { failure = failure ?? error }
    }
    if let failure { throw failure }
  }

  private static func isHere(_ user: String) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    return !user.isEmpty && !departed.contains(user)
  }

  private static func leave(_ user: String) {
    lock.lock()
    defer { lock.unlock() }
    departed.insert(user)
  }

  private static var people: URL { places.support.appendingPathComponent("NessiePeople", isDirectory: true) }

  private static func folder(_ user: String) -> URL {
    people.appendingPathComponent(digest(user), isDirectory: true)
  }
}

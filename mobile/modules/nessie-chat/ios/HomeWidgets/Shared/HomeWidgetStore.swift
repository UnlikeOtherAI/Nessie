import Foundation
import Security

/// One widget of a person's own in one team, as iCloud and this device keep it. It holds how the widget looks and
/// what it reads. What it read is in `HomeWidgetStore.content` and leaves the device with the person.
struct HomeWidgetRecord: Identifiable {
  let id: String
  let userID, teamID, teamName: String
  var updatedAt: Date
  /// Nil once it was deleted. The other devices have to hear about that too.
  var design: HomeWidgetDesign?
  /// The painted background's file. A new picture gets a new name, so a device never shows half of a change.
  var picture: String?

  init(id: String = UUID().uuidString.lowercased(), userID: String, teamID: String, teamName: String,
       design: HomeWidgetDesign?, picture: String? = nil, updatedAt: Date = .now) {
    (self.id, self.userID, self.teamID, self.teamName) = (id, userID, teamID, teamName)
    (self.design, self.picture, self.updatedAt) = (design, picture, updatedAt)
  }

  init?(_ data: Data) {
    guard let json = HomeWidgetJSON(data: data), let id = json["id"].text, UUID(uuidString: id) != nil,
      let user = json["userId"].text, let team = json["teamId"].text, let updated = json["updatedAt"].number
    else { return nil }
    self.init(
      id: id, userID: user, teamID: team, teamName: json["teamName"].text ?? "",
      design: json["design"].data.flatMap(HomeWidgetDesign.init(document:)),
      picture: json["picture"].text.flatMap { UUID(uuidString: $0) == nil ? nil : $0 },
      updatedAt: Date(timeIntervalSince1970: updated / 1000))
    // A design of a later version of the app that this one cannot draw is not a deleted one.
    if design == nil, json["design"].exists { return nil }
  }

  var data: Data? {
    var fields: [String: Any] = [
      "format": 1, "id": id, "userId": userID, "teamId": teamID, "teamName": teamName,
      "updatedAt": (updatedAt.timeIntervalSince1970 * 1000).rounded()
    ]
    fields["picture"] = picture
    fields["design"] = design.flatMap { try? JSONSerialization.jsonObject(with: $0.document) }
    return try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])
  }
}

/// The folder the app and its Home Screen widgets share.
struct HomeWidgetStore {
  let folder: URL
  /// The App Group, which is also the group of the Keychain items both can read.
  let group: String

  static let shared: HomeWidgetStore? = {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "NessieDictationAppGroup") as? String,
      let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    return HomeWidgetStore(folder: container.appendingPathComponent("HomeWidgets", isDirectory: true), group: group)
  }()

  private var records: URL { folder.appendingPathComponent("Designs", isDirectory: true) }
  private var contents: URL { folder.appendingPathComponent("Content", isDirectory: true) }

  /// The deleted ones too.
  func all() -> [HomeWidgetRecord] {
    let files = (try? FileManager.default.contentsOfDirectory(at: records, includingPropertiesForKeys: nil)) ?? []
    return files.filter { $0.pathExtension == "json" }
      .compactMap { try? Data(contentsOf: $0) }.compactMap(HomeWidgetRecord.init)
      .sorted { $0.updatedAt > $1.updatedAt }
  }

  func record(_ id: String) -> HomeWidgetRecord? {
    guard UUID(uuidString: id) != nil else { return nil }
    return (try? Data(contentsOf: file(id, "json"))).flatMap(HomeWidgetRecord.init)
  }

  func file(_ name: String, _ kind: String) -> URL {
    records.appendingPathComponent(name).appendingPathExtension(kind)
  }

  func picture(of record: HomeWidgetRecord) -> URL? { record.picture.map { file($0, "jpg") } }

  func save(_ record: HomeWidgetRecord) throws {
    guard let data = record.data else { throw CocoaError(.fileWriteUnknown) }
    try write(data, to: file(record.id, "json"))
    if record.design == nil { try? FileManager.default.removeItem(at: content(record.id)) }
  }

  func savePicture(_ data: Data, name: String) throws { try write(data, to: file(name, "jpg")) }

  /// Pictures no widget shows any more.
  func removeUnusedPictures(keeping: Set<String>) {
    let files = (try? FileManager.default.contentsOfDirectory(at: records, includingPropertiesForKeys: nil)) ?? []
    for file in files where file.pathExtension == "jpg" {
      let name = file.deletingPathExtension().lastPathComponent
      if !keeping.contains(name) { try? FileManager.default.removeItem(at: file) }
    }
  }

  // MARK: The widgets nobody chose a design for

  private var standing: URL { folder.appendingPathComponent("stand-in") }

  /// The design worked on last, so a widget just added is never an empty box. Once one is on the Home Screen it keeps
  /// its design when another is saved.
  func standIn() -> HomeWidgetRecord? {
    let kept = (try? String(contentsOf: standing, encoding: .utf8)).flatMap(record)
    return kept?.design == nil ? all().first { $0.design != nil } : kept
  }

  func keepStandIn(_ id: String) { try? write(Data(id.utf8), to: standing) }

  func forgetStandIn() { try? FileManager.default.removeItem(at: standing) }

  // MARK: What a widget last showed

  private func content(_ id: String) -> URL { contents.appendingPathComponent(id).appendingPathExtension("json") }

  func readContent(_ id: String) -> HomeWidgetContent? {
    (try? Data(contentsOf: content(id))).flatMap(HomeWidgetJSON.init(data:)).flatMap { HomeWidgetContent($0) }
  }

  func saveContent(_ json: HomeWidgetJSON, of id: String) {
    if let data = json.data { try? write(data, to: content(id)) }
  }

  func forgetContent(_ id: String) { try? FileManager.default.removeItem(at: content(id)) }

  /// Everything of this person on this device. Their designs stay in their iCloud.
  func forget(user: String) {
    for record in all() where record.userID == user {
      forgetContent(record.id)
      for file in [file(record.id, "json"), picture(of: record)].compactMap({ $0 }) {
        try? FileManager.default.removeItem(at: file)
      }
      forgetFeed(user: user, team: record.teamID)
    }
  }

  /// A widget updates while the phone is locked, so the files open after the first unlock.
  private func write(_ data: Data, to file: URL) throws {
    try FileManager.default.createDirectory(
      at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  // MARK: The key a widget reads with

  /// It opens the values of this person's widgets in one team, and nothing else (`HomeWidgetFeed` on the server).
  struct Feed: Codable {
    let key: String
    let endpoint: URL
  }

  func feed(user: String, team: String) -> Feed? {
    var query = item(user, team)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var found: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data
    else { return nil }
    return try? JSONDecoder().decode(Feed.self, from: data)
  }

  @discardableResult
  func saveFeed(_ feed: Feed, user: String, team: String) -> Bool {
    guard let data = try? JSONEncoder().encode(feed) else { return false }
    let fields: [String: Any] = [
      kSecValueData as String: data,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    ]
    var status = SecItemUpdate(item(user, team) as CFDictionary, fields as CFDictionary)
    if status == errSecItemNotFound {
      status = SecItemAdd(item(user, team).merging(fields) { $1 } as CFDictionary, nil)
    }
    return status == errSecSuccess
  }

  func forgetFeed(user: String, team: String) { SecItemDelete(item(user, team) as CFDictionary) }

  private func item(_ user: String, _ team: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "works.nessie.home-widgets",
      kSecAttrAccount as String: user + "." + team, kSecAttrAccessGroup as String: group,
      kSecUseDataProtectionKeychain as String: true
    ]
  }
}

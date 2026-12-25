import CryptoKit
import Foundation

/// What is known about one send. It is written before the request leaves, so an app closed while an email
/// is on its way can only ask what became of it and never offers Send again.
struct MailSendReceipt: Codable, Equatable {
  /// Names this email to the server: a repeated request replays the first one.
  var requestID = UUID().uuidString.lowercased()
  var draftID: String?
  var actionID: String?
  var state = "draft"
  var sendAfter: String?
  /// A change to a provider draft was sent and not answered.
  var updating: Bool?

  var finished: Bool { ["sent", "discarded", "acknowledged"].contains(state) }
  var editing: Bool { state == "draft" }
  /// The server still has an answer to give about this send.
  var pending: Bool {
    ["held", "sending", "dispatching", "updating", "checking", "ready"].contains(state) && action != nil
  }
  /// Provider sends are named by their draft, also when the answer to Send was lost.
  var action: String? { actionID ?? draftID }
  var undoDeadline: Date? {
    guard ["held", "sending"].contains(state), let sendAfter else { return nil }
    return chatDate(sendAfter)
  }

  static func action(_ id: String) -> String? { UUID(uuidString: id) == nil ? nil : id }

  /// A person may write again. A send that was undone is over, so the next one needs a name of its own.
  mutating func reopen(undone: Bool) {
    state = "draft"
    actionID = nil
    sendAfter = nil
    updating = nil
    if undone { requestID = UUID().uuidString.lowercased() }
  }
}

struct MailComposeUpload: Codable, Hashable, Identifiable {
  let id: String
  let filename: String
  let bytes: Int

  init(id: String, filename: String, bytes: Int) {
    self.id = id
    self.filename = filename
    self.bytes = bytes
  }

  init?(_ file: ChatValue, name: String, size: Int) {
    guard UUID(uuidString: file.id) != nil else { return nil }
    id = file.id
    filename = file["filename"].text.isEmpty ? name : file["filename"].text
    bytes = size
  }
}

/// A file of the email being forwarded. It is read from the mailbox when the email is sent.
struct MailForwardedFile: Codable, Hashable, Identifiable {
  let source: String
  let accountID: String
  let threadID: String
  let messageID: String
  let index: Int
  let folder: String?
  let filename: String
  let bytes: Int

  var id: String { "\(source):\(accountID):\(messageID):\(index)" }

  var payload: [String: Any] {
    var fields: [String: Any] = [
      "source": source, "accountId": accountID, "threadId": threadID, "messageId": messageID,
      "attachmentIndex": index
    ]
    if let folder, !folder.isEmpty { fields["folder"] = folder }
    return fields
  }
}

struct MailDraftFiles: Codable, Equatable {
  var uploads: [MailComposeUpload] = []
  var documents: [NessiePickedDocument] = []
  var forwarded: [MailForwardedFile] = []
  /// The provider draft's own files that stay, by fingerprint. Their names are never stored.
  var kept: [String] = []
}

/// Only what the writer changed is stored. A reply's headers and a provider draft's text are read again.
struct MailStoredDraft: Codable, Equatable {
  var to: String?
  var cc: String?
  var bcc: String?
  var subject: String?
  var message: String?
  var signature: Bool?
  var plain: Bool?
  var files: MailDraftFiles?
  /// Files as an earlier version of the app stored them.
  var uploads: [MailComposeUpload]?
}

struct MailComposeDraftStore {
  let key: String
  let accountKey: String
  private let user: String

  init(api: ChatAPI, account: ChatPath.MailAccountRouteRef, target: ChatPath.MailComposeRouteTarget) {
    let scope = api.drafts.scope
    user = scope.user
    let principal = [scope.endpoint.absoluteString, scope.organization, scope.team, scope.user]
    accountKey = Self.hash(principal + [account.source, account.accountID])
    let base = "/mail/" + account.source + "/" + Self.encode(account.accountID)
    var identity = [
      base, account.source == "mailbox" && target.folder?.uppercased() != "INBOX" ? target.folder : nil, nil,
      target.agentCardID, target.draftID, target.mode == "new" ? nil : target.threadID,
      target.mode == "new" ? nil : target.replyMessageID,
      target.answersAll ? "1" : nil
    ].map { $0 ?? "" }
    // Keep the original receipt key so an upgrade cannot mint another send for an ambiguous action.
    if target.mode == "forward" { identity.append("forward") }
    let seed = [target.to, target.subject, target.body].map { $0 ?? "" }
    if seed.contains(where: { !$0.isEmpty }) { identity += seed }
    key = "Nessie.mail.send." + Self.hash(principal + identity)
  }

  private static func encode(_ value: String) -> String {
    value.addingPercentEncoding(
      withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_.~"))) ?? ""
  }

  private static func hash(_ fields: [String]) -> String {
    SHA256.hash(data: (try? JSONEncoder().encode(fields)) ?? Data()).map { String(format: "%02x", $0) }.joined()
  }

  private func location(_ category: String) -> URL {
    PersonStore.item(accountKey, on: .mail, user: user).appendingPathComponent(category, isDirectory: true)
  }

  private func read<T: Decodable>(_ type: T.Type, category: String) throws -> T? {
    let file = location(category).appendingPathComponent(key)
    do {
      return try JSONDecoder().decode(type, from: Data(contentsOf: file))
    } catch let error as CocoaError where Self.missing(error) { return nil }
  }

  private func write<T: Encodable>(_ value: T, category: String) throws {
    let directory = location(category)
    try PersonStore.open(directory, user: user)
    try JSONEncoder().encode(value).write(
      to: directory.appendingPathComponent(key), options: [.atomic, .completeFileProtection])
  }

  private func remove(_ url: URL) throws {
    do { try FileManager.default.removeItem(at: url) } catch let error as CocoaError where Self.missing(error) {}
  }

  private static func missing(_ error: CocoaError) -> Bool {
    error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile
  }

  func readDraft() throws -> MailStoredDraft? { try read(MailStoredDraft.self, category: "drafts") }

  func save(_ draft: MailStoredDraft) throws {
    if draft == MailStoredDraft() { try clearDraft() } else { try write(draft, category: "drafts") }
  }

  func clearDraft() throws { try remove(location("drafts").appendingPathComponent(key)) }

  func readReceipt() throws -> MailSendReceipt? {
    if let current = try read(MailSendReceipt.self, category: "receipts") { return current }
    guard let legacy = UserDefaults.standard.data(forKey: key) else { return nil }
    return try JSONDecoder().decode(MailSendReceipt.self, from: legacy)
  }

  func save(_ receipt: MailSendReceipt) throws {
    try write(receipt, category: "receipts")
    UserDefaults.standard.removeObject(forKey: key)
  }

  func clear() throws {
    try clearDraft()
    try remove(location("receipts").appendingPathComponent(key))
    UserDefaults.standard.removeObject(forKey: key)
  }

  /// Access to the mailbox ended: what was written for it goes, what was sent from it stays known.
  static func forgetDrafts(api: ChatAPI, account: ChatPath.MailAccountRouteRef) {
    let store = MailComposeDraftStore(
      api: api, account: account, target: ChatPath.MailComposeRouteTarget(account: account))
    try? store.remove(store.location("drafts"))
    try? store.remove(store.location("provider-files"))
  }
}

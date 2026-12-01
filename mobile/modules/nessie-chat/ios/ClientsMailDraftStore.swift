import CryptoKit
import Foundation

struct MailSendReceipt: Codable {
  var requestID = UUID().uuidString
  var draftID: String?
  var actionID: String?
  var state = "draft"

  var finished: Bool { ["sent", "discarded", "acknowledged"].contains(state) }

  mutating func acceptSMTPResponse(_ result: ChatValue) {
    actionID = actionID ?? Self.action(result["actionId"].text)
    switch result["status"].text {
    case "sent": state = "sent"
    case "dispatching" where actionID != nil: state = "dispatching"
    default: state = actionID == nil ? "delivery_unknown" : "checking"
    }
  }

  mutating func acceptSMTPFailure(code: String?, action: String) {
    actionID = actionID ?? Self.action(action)
    if actionID != nil {
      state = "checking"
    } else if ["ATTACHMENTS_TOO_LARGE", "ATTACHMENTS_UNAVAILABLE", "INVALID_RECIPIENT", "VALIDATION_ERROR",
               "EMAIL_PICTURE_UNAVAILABLE", "EMAIL_PICTURE_UNSUPPORTED", "EMAIL_PICTURE_TOO_LARGE",
               "EMAIL_MEDIA_LIMIT", "EMAIL_DOCUMENT_UNAVAILABLE", "EMAIL_DOCUMENT_NOT_SHAREABLE",
               "EMAIL_DOCUMENT_NOT_SHARED"].contains(code ?? "") {
      // These checks run before the provider call. Editing the refused submission is safe.
      requestID = UUID().uuidString
      state = "draft"
    } else { state = "delivery_unknown" }
  }

  static func action(_ id: String) -> String? { UUID(uuidString: id) == nil ? nil : id }
}

/// Only changes the writer made are saved. Unchanged reply headers, provider attachments and message history stay live.
struct ClientsMailDraft: Codable, Equatable {
  struct Upload: Codable, Equatable {
    let id: String
    let filename: String
    let bytes: Int

    init?(_ file: ChatValue) {
      guard UUID(uuidString: file.id) != nil else { return nil }
      id = file.id
      filename = file["filename"].text
      bytes = Int(file["sizeBytes"].text) ?? file["sizeBytes"].count
    }

    var wire: ChatValue {
      .object(["id": .string(id), "filename": .string(filename), "sizeBytes": .number(Double(bytes))])
    }
  }
  var to: String?
  var cc: String?
  var bcc: String?
  var subject: String?
  var message: String?
  var signature: Bool?
  var uploads: [Upload] = []

  func edits(since base: Self) -> Self {
    Self(to: to == base.to ? nil : to, cc: cc == base.cc ? nil : cc, bcc: bcc == base.bcc ? nil : bcc,
         subject: subject == base.subject ? nil : subject, message: message == base.message ? nil : message,
         signature: signature, uploads: uploads)
  }
}

/// A provider draft can remember user uploads and a removal decision without storing its contents or filenames.
struct ClientsMailProviderFiles: Codable, Equatable {
  var uploads: [ClientsMailDraft.Upload] = []
  var removedFingerprints: Set<String> = []
}

struct ClientsMailDraftStore {
  let key: String
  let accountKey: String
  init(api: ChatAPI, route: ClientsMailRoute) {
    let scope = api.drafts.scope
    let principal = [scope.endpoint.absoluteString, scope.organization, scope.team, scope.user]
    accountKey = Self.hash(principal + [route.source, route.accountID])
    let identity = [route.base, route.folder, route.query["compose"], route.query["agentCard"],
      route.query["draftId"], route.query["threadId"], route.query["reply"], route.query["replyAll"]].map { $0 ?? "" }
    // Keep the original receipt key so an upgrade cannot mint another send for an ambiguous action.
    key = "Nessie.mail.send." + Self.hash(principal + identity)
  }
  private static func hash(_ fields: [String]) -> String {
    SHA256.hash(data: (try? JSONEncoder().encode(fields)) ?? Data()).map { String(format: "%02x", $0) }.joined()
  }
  private func location(_ category: String) throws -> URL {
    try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: false)
      .appendingPathComponent("ConnectedMail", isDirectory: true).appendingPathComponent(accountKey, isDirectory: true)
      .appendingPathComponent(category, isDirectory: true)
  }
  private func read<T: Decodable>(_ type: T.Type, category: String) throws -> T? {
    let file = try location(category).appendingPathComponent(key)
    do { return try JSONDecoder().decode(type, from: Data(contentsOf: file)) }
    catch let error as CocoaError where [.fileReadNoSuchFile, .fileNoSuchFile].contains(error.code) { return nil }
  }
  private func write<T: Encodable>(_ value: T, category: String) throws {
    var directory = try location(category)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
      attributes: [.protectionKey: FileProtectionType.complete])
    var policy = URLResourceValues()
    policy.isExcludedFromBackup = true
    try directory.setResourceValues(policy)
    try JSONEncoder().encode(value).write(to: directory.appendingPathComponent(key),
      options: [.atomic, .completeFileProtection])
  }
  private func remove(_ url: URL) throws {
    do { try FileManager.default.removeItem(at: url) }
    catch let error as CocoaError where [.fileReadNoSuchFile, .fileNoSuchFile].contains(error.code) { return }
  }
  func readDraft() throws -> ClientsMailDraft? { try read(ClientsMailDraft.self, category: "drafts") }
  func save(_ draft: ClientsMailDraft) throws {
    if draft == ClientsMailDraft() { try clearDraft() }
    else { try write(draft, category: "drafts") }
  }
  func clearDraft() throws { try remove(location("drafts").appendingPathComponent(key)) }
  func clearAccountDrafts() throws {
    try remove(location("drafts"))
    try remove(location("provider-files"))
  }
  func providerFiles() throws -> ClientsMailProviderFiles {
    try read(ClientsMailProviderFiles.self, category: "provider-files") ?? ClientsMailProviderFiles()
  }
  func save(_ selection: ClientsMailProviderFiles) throws {
    if selection == ClientsMailProviderFiles() { try clearProviderFiles() }
    else { try write(selection, category: "provider-files") }
  }
  func clearProviderFiles() throws { try remove(location("provider-files").appendingPathComponent(key)) }

  func readReceipt() throws -> MailSendReceipt? {
    if let current = try read(MailSendReceipt.self, category: "receipts") { return current }
    guard let legacy = UserDefaults.standard.data(forKey: key) else { return nil }
    return try JSONDecoder().decode(MailSendReceipt.self, from: legacy)
  }
  func save(_ receipt: MailSendReceipt) throws {
    try write(receipt, category: "receipts")
    UserDefaults.standard.removeObject(forKey: key)
  }
  func clearFinished() throws {
    guard try readReceipt()?.finished == true else { return }
    try clearDraft()
    try clearProviderFiles()
    try remove(location("receipts").appendingPathComponent(key))
    UserDefaults.standard.removeObject(forKey: key)
  }
}

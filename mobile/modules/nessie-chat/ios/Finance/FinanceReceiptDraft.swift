import CryptoKit
import Foundation

struct ReceiptSource: Codable, Equatable {
  let filename: String
  let mime: String
  let bytes: Data
  static let limit = 10 * 1024 * 1024

  init(name: String, data: Data) throws {
    guard !name.isEmpty, name.utf16.count <= 240, (1...Self.limit).contains(data.count) else {
      throw CocoaError(.fileReadTooLarge)
    }
    if data.starts(with: "%PDF-".utf8) {
      mime = "application/pdf"
    } else if data.starts(with: [0xff, 0xd8, 0xff]) {
      mime = "image/jpeg"
    } else if data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]) {
      mime = "image/png"
    } else if name.lowercased().hasSuffix(".xml"), Self.xmlPrefix(data) {
      mime = "application/xml"
    } else { throw CocoaError(.fileReadCorruptFile) }
    filename = name
    bytes = data
  }

  private static func xmlPrefix(_ data: Data) -> Bool {
    let prefix = data.drop(while: { [0xef, 0xbb, 0xbf, 0xfe, 0xff, 0, 9, 10, 13, 32].contains($0) })
    return prefix.first == 60
  }

  static func read(_ url: URL) throws -> Self {
    let access = url.startAccessingSecurityScopedResource()
    defer { if access { url.stopAccessingSecurityScopedResource() } }
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    return try Self(name: url.lastPathComponent, data: handle.read(upToCount: limit + 1) ?? Data())
  }

  var payload: [String: String] {
    ["filename": filename, "mime": mime, "original": bytes.base64EncodedString()]
  }
}

struct FinanceReceiptDraft: Codable, Equatable {
  static let currencies = ["GBP", "EUR", "USD", "CZK", "JPY", "KWD", "PLN", "HUF", "RON", "DKK", "SEK", "BGN"]
  var values = [String: String]()
  var source: ReceiptSource?
  var edited = Set<String>()
  var uncertain = false
  var key: String

  init(row: ChatValue?, key: String?) {
    self.key = key ?? UUID().uuidString.lowercased()
    guard let facts = row?["facts"] else { return }
    for field in ["merchant", "date", "vatAmount", "paidBy"] { values[field] = facts[field].text }
    values["description"] = facts["label"].text
    values["amount"] = facts["money"]["amount"].text
    values["currency"] = facts["money"]["currency"].text
  }

  subscript(_ field: String) -> String {
    get { values[field] ?? "" }
    set {
      edited.insert(field)
      values[field] = newValue
    }
  }

  mutating func replace(_ file: ReceiptSource) {
    source = file
    values = values.filter { edited.contains($0.key) }
  }

  mutating func fill(from facts: ChatValue) {
    for (key, value) in ["merchant": facts["supplier"], "description": facts["supplier"], "date": facts["date"],
                         "currency": facts["money"]["currency"], "amount": facts["money"]["amount"],
                         "vatAmount": facts["vatAmount"]] where !edited.contains(key) && !value.text.isEmpty {
      values[key] = value.text
    }
  }

  private func amount(_ raw: String, scale: Int, signed: Bool) -> String? {
    let value = raw.replacingOccurrences(of: ",", with: ".")
    let digits = value.hasPrefix("-") && signed ? String(value.dropFirst()) : value
    let parts = digits.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count <= 2, let whole = parts.first, (1...18).contains(whole.count),
      whole.count == 1 || !whole.hasPrefix("0"), parts.count == 1 || (!parts[1].isEmpty && parts[1].count <= scale),
      parts.allSatisfy({ $0.allSatisfy { "0123456789".contains($0) } }),
      !value.hasPrefix("-") || digits.contains(where: { "123456789".contains($0) })
    else { return nil }
    return value
  }

  var facts: [String: Any]? {
    let currency = self["currency"]
    let scale = currency == "JPY" ? 0 : currency == "KWD" ? 3 : 2
    let label = self["description"].trimmingCharacters(in: .whitespacesAndNewlines)
    let merchant = self["merchant"].trimmingCharacters(in: .whitespacesAndNewlines)
    guard !label.isEmpty, label.utf16.count <= 240, merchant.utf16.count <= 240, !self["date"].isEmpty,
      Self.currencies.contains(currency), ["company", "employee"].contains(self["paidBy"]),
      let total = amount(self["amount"], scale: scale, signed: true) else { return nil }
    var data: [String: Any] = [
      "label": label, "date": self["date"], "paidBy": self["paidBy"],
      "money": ["currency": currency, "amount": total], "merchant": NSNull(), "vatAmount": NSNull()
    ]
    if !merchant.isEmpty { data["merchant"] = merchant }
    if !self["vatAmount"].isEmpty {
      guard let vat = amount(self["vatAmount"], scale: 3, signed: false) else { return nil }
      data["vatAmount"] = vat
    }
    return data
  }
}

/// The opaque draft address is usable only by the same sign-in, team and revision.
/// Serialize writes so a late autosave cannot resurrect a confirmed submission.
actor ReceiptDraftStore {
  static let shared = ReceiptDraftStore()

  static func slot(_ session: FinanceSession, row: ChatValue?) -> String? {
    guard !session.sessionID.isEmpty else { return nil }
    let api = session.api
    let key = row.map { $0.id + ":" + String($0["revision"].count) } ?? session.route.params["draft"]
    guard let key else { return nil }
    let scope = [api.endpoint.absoluteString, api.userID, api.organizationID, api.teamID, session.sessionID, key]
    return SHA256.hash(data: Data(scope.joined(separator: "|").utf8)).map { String(format: "%02x", $0) }.joined()
  }

  private let folder = URL.applicationSupportDirectory
    .appending(path: "NessieExpenseDrafts", directoryHint: .isDirectory)
  private let lifetime: TimeInterval = 7 * 86400

  func load(_ slot: String) -> FinanceReceiptDraft? {
    let files = try? FileManager.default.contentsOfDirectory(
      at: folder, includingPropertiesForKeys: [.contentModificationDateKey]
    )
    for url in files ?? [] where expired(url) { try? FileManager.default.removeItem(at: url) }
    let url = folder.appending(path: slot)
    guard !expired(url), let bytes = try? Data(contentsOf: url) else { return nil }
    return try? PropertyListDecoder().decode(FinanceReceiptDraft.self, from: bytes)
  }

  private func expired(_ url: URL) -> Bool {
    guard let modified = try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
    else { return true }
    return Date().timeIntervalSince(modified) >= lifetime
  }

  func write(_ slot: String, _ draft: FinanceReceiptDraft?) throws {
    try Task.checkCancellation()
    let url = folder.appending(path: slot)
    guard let draft else { try? FileManager.default.removeItem(at: url); return }
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var directory = folder
    var flags = URLResourceValues()
    flags.isExcludedFromBackup = true
    try directory.setResourceValues(flags)
    let bytes = try PropertyListEncoder().encode(draft)
    try bytes.write(to: url, options: [.atomic, .completeFileProtection])
  }
}

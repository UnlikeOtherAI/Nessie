import CryptoKit
import Foundation

struct ReceiptSource: Codable, Equatable {
  let filename: String
  let mime: String
  let bytes: Data
  static let limit = 10 * 1024 * 1024

  init(name: String, data: Data, csv: Bool = false, payroll: Bool = false) throws {
    guard !name.isEmpty, name.utf16.count <= 240, (1...Self.limit).contains(data.count) else {
      throw CocoaError(.fileReadTooLarge)
    }
    if payroll {
      let suffix = (name as NSString).pathExtension.lowercased()
      guard ["csv", "tsv", "xlsx"].contains(suffix), data.count <= 262_144, name.utf16.count <= 120 else {
        throw CocoaError(.fileReadCorruptFile)
      }
      mime = "application/octet-stream"
    } else if csv {
      guard name.lowercased().hasSuffix(".csv"), data.count <= 512 * 1024 else {
        throw CocoaError(.fileReadCorruptFile)
      }
      mime = "text/csv"
    } else if data.starts(with: "%PDF-".utf8) {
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

  static func read(_ url: URL, csv: Bool = false, payroll: Bool = false) throws -> Self {
    let access = url.startAccessingSecurityScopedResource()
    defer { if access { url.stopAccessingSecurityScopedResource() } }
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    let maximum = payroll ? 262_144 : csv ? 512 * 1024 : limit
    let data = try handle.read(upToCount: maximum + 1) ?? Data()
    return try Self(name: url.lastPathComponent, data: data, csv: csv, payroll: payroll)
  }

  var payload: [String: String] {
    ["filename": filename, "mime": mime, "original": bytes.base64EncodedString()]
  }
}

struct FinanceReceiptDraft: Codable, Equatable {
  static let currencies = financeCurrencies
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

  var facts: [String: Any]? {
    guard ["company", "employee"].contains(self["paidBy"]), var fields = bookFacts else { return nil }
    fields["paidBy"] = self["paidBy"]
    return fields
  }

  var bookFacts: [String: Any]? {
    let currency = self["currency"]
    let scale = currency == "JPY" ? 0 : currency == "KWD" ? 3 : 2
    let label = self["description"].trimmingCharacters(in: .whitespacesAndNewlines)
    let merchant = self["merchant"].trimmingCharacters(in: .whitespacesAndNewlines)
    guard !label.isEmpty, label.utf16.count <= 240, merchant.utf16.count <= 240, !self["date"].isEmpty,
      Self.currencies.contains(currency),
      let total = financeDecimal(self["amount"], scale: scale, signed: true) else { return nil }
    var data: [String: Any] = [
      "label": label, "date": self["date"],
      "money": ["currency": currency, "amount": total], "merchant": NSNull(), "vatAmount": NSNull()
    ]
    if !merchant.isEmpty { data["merchant"] = merchant }
    if !self["vatAmount"].isEmpty {
      guard let vat = financeDecimal(self["vatAmount"], scale: 3, signed: false) else { return nil }
      data["vatAmount"] = vat
    }
    return data
  }
}

/// The opaque draft address is usable only by the same sign-in, team and revision.
/// Serialize writes so a late autosave cannot resurrect a confirmed submission.
enum ReceiptDraftStore {
  static let shared = FinanceDeviceStore(directory: "NessieExpenseDrafts")

  static func slot(_ session: FinanceSession, row: ChatValue?) -> String? {
    guard !session.sessionID.isEmpty else { return nil }
    let api = session.api
    let key = row.map { $0.id + ":" + String($0["revision"].count) } ?? session.route.params["draft"]
    guard let key else { return nil }
    return FinanceDeviceStore.slot(api: api, sessionID: session.sessionID, key: key)
  }
}

actor FinanceDeviceStore {
  static let documents = FinanceDeviceStore(directory: "NessieInvoiceDrafts")

  static func slot(api: ChatAPI, sessionID: String, key: String) -> String {
    let scope = [api.endpoint.absoluteString, api.userID, api.organizationID, api.teamID, sessionID, key]
    return SHA256.hash(data: Data(scope.joined(separator: "|").utf8)).map { String(format: "%02x", $0) }.joined()
  }

  static let operations = FinanceDeviceStore(directory: "NessieFinanceOperations", lifetime: .infinity)
  private let folder: URL
  private let lifetime: TimeInterval

  init(directory: String, lifetime: TimeInterval = 7 * 86400) {
    self.lifetime = lifetime
    folder = URL.applicationSupportDirectory.appending(path: directory, directoryHint: .isDirectory)
  }

  func load(_ slot: String) -> FinanceReceiptDraft? {
    guard let bytes = try? read(slot) else { return nil }
    return try? PropertyListDecoder().decode(FinanceReceiptDraft.self, from: bytes)
  }

  func read(_ slot: String) throws -> Data? {
    let url = folder.appending(path: slot)
    if !lifetime.isFinite {
      do {
        return try Data(contentsOf: url)
      } catch let failure as CocoaError where failure.code == .fileReadNoSuchFile { return nil }
    }
    let files = try? FileManager.default.contentsOfDirectory(
      at: folder, includingPropertiesForKeys: [.contentModificationDateKey]
    )
    for url in files ?? [] where expired(url) { try? FileManager.default.removeItem(at: url) }
    guard !expired(url) else { return nil }
    return try Data(contentsOf: url)
  }

  private func expired(_ url: URL) -> Bool {
    guard let modified = try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
    else { return true }
    return Date().timeIntervalSince(modified) >= lifetime
  }

  func write(_ slot: String, _ draft: FinanceReceiptDraft?) throws {
    try persist(slot, bytes: draft.map { try PropertyListEncoder().encode($0) })
  }

  func replace(_ slot: String, expected: Data?, bytes: Data) throws {
    guard try read(slot) == expected else { throw DraftStateError("mismatch") }
    try persist(slot, bytes: bytes)
    guard try read(slot) == bytes else { throw DraftStateError("storage") }
  }

  func persist(_ slot: String, bytes: Data?) throws {
    try Task.checkCancellation()
    let url = folder.appending(path: slot)
    guard let bytes else {
      if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
      return
    }
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var directory = folder
    var flags = URLResourceValues()
    flags.isExcludedFromBackup = true
    try directory.setResourceValues(flags)
    try bytes.write(to: url, options: [.atomic, .completeFileProtection])
  }
}

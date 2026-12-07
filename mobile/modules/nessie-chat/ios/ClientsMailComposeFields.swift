import SwiftUI
import UniformTypeIdentifiers

final class MailComposeFields: ObservableObject {
  @Published var to = "" { didSet { saveEdits() } }
  @Published var cc = "" { didSet { saveEdits() } }
  @Published var bcc = "" { didSet { saveEdits() } }
  @Published var subject = "" { didSet { saveEdits() } }
  @Published var message = "" { didSet { saveEdits() } }
  @Published var files: [ChatValue] = [] { didSet { saveEdits() } }
  @Published var retained: [ChatValue] = [] { didSet { saveEdits() } }
  @Published var signature: Bool? { didSet { saveEdits() } }
  @Published var busy = false
  var inReplyTo: String?
  var threadID: String?
  var hydrated = false
  var accountKey = ""
  weak var writer: ChatAPI?
  var storage: ClientsMailDraftStore?
  var providerStorage: ClientsMailDraftStore?
  var liveFingerprints = Set<String>()
  var baseline = ClientsMailDraft()
  @Published var storageError: String?
  var snapshot: ClientsMailDraft {
    ClientsMailDraft(to: to, cc: cc, bcc: bcc, subject: subject, message: message, signature: signature,
      uploads: files.compactMap(ClientsMailDraft.Upload.init))
  }
  func apply(_ draft: ClientsMailDraft) {
    if let value = draft.to { to = value }
    if let value = draft.cc { cc = value }
    if let value = draft.bcc { bcc = value }
    if let value = draft.subject { subject = value }
    if let value = draft.message { message = value }
    signature = draft.signature
    files = draft.uploads.map(\.wire)
  }
  private func saveEdits() {
    guard writer?.isActive == true else { return }
    do {
      if let storage { try storage.save(snapshot.edits(since: baseline)) }
      else if let providerStorage {
        let retainedIDs = Set(retained.map { $0["fingerprint"].text })
        try providerStorage.save(ClientsMailProviderFiles(uploads: files.compactMap(ClientsMailDraft.Upload.init),
          removedFingerprints: liveFingerprints.subtracting(retainedIDs)))
      }
      storageError = nil
    }
    catch { storageError = error.localizedDescription }
  }
}

final class MailFormCache: NSObject {
  var forms: [String: MailComposeFields] = [:]
  static let sessions = NSMapTable<ChatDrafts, MailFormCache>.weakToStrongObjects()
  static func fields(_ scope: ChatDrafts, key: String, accountKey: String) -> MailComposeFields {
    let cache = sessions.object(forKey: scope) ?? MailFormCache()
    sessions.setObject(cache, forKey: scope)
    if let form = cache.forms[key] { return form }
    let form = MailComposeFields()
    form.accountKey = accountKey
    cache.forms[key] = form
    return form
  }
}

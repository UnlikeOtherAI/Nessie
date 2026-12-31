import SwiftUI
import UIKit

/// One email being written, saved or sent.
///
/// What the person changes is stored as they type, so leaving the composer or the app keeps it. Before Send
/// leaves the phone the receipt is stored too: from then on only the server's answer can offer Send again.
@MainActor
final class MailComposeModel: ObservableObject {
  enum Phase: Equatable {
    case loading
    case failed(String)
    /// The mailbox cannot be written from. Its settings say why.
    case refused(String)
    case editing
    case unsupported(String, [String])
    case outcome
  }

  struct PendingFile: Identifiable {
    let id = UUID()
    let name: String
    let mime: String
    let load: () async throws -> Data
    var failed: String?
  }

  let api: ChatAPI
  @Published private(set) var target: ChatPath.MailComposeRouteTarget
  @Published var phase = Phase.loading {
    didSet { if phase == .outcome { watch() } }
  }
  @Published private(set) var accounts: [MailAccountItem] = []
  @Published private(set) var account: MailAccountItem?
  @Published var content = MailComposeContent() {
    didSet { if content != oldValue { edited() } }
  }
  @Published var pendingFiles: [PendingFile] = []
  @Published var receipt = MailSendReceipt()
  @Published var error: String?
  @Published var storageError = false
  @Published var busy = false
  @Published var savingDraft = false
  @Published var savedAt: Date?
  /// The first text may already be a Gmail draft, so the server refuses a second one under its name.
  @Published var draftConflict = false
  @Published var media = MailMediaReview()
  @Published var correspondents: [MailContactSuggestion] = []
  /// The email this composer sent has left, so there is nothing more to show.
  @Published var closed = false

  var store: MailComposeDraftStore?
  var baseline = MailComposeContent()
  var inReplyTo: String?
  /// The whole chain of the email answered, spelled as its senders spelled it: other mail systems compare it exactly.
  var references: [String] = []
  var providerThreadID: String?
  /// The provider draft as it was last written: Send needs its fingerprint.
  var saved: (content: MailComposeContent, fingerprint: String)?
  var saving: Task<String, Error>?
  var onSent: (() -> Void)?
  /// False while the composer only follows an email sent before it was opened.
  var sentHere = false
  private var watching: Task<Void, Never>?
  private var hydrating = false
  private var autosave: Task<Void, Never>?
  private var mediaCheck: Task<Void, Never>?
  private var loadID = UUID()

  init(api: ChatAPI, target: ChatPath.MailComposeRouteTarget) {
    self.api = api
    self.target = target
  }

  var source: String { account?.source ?? "" }
  var hasProviderDraft: Bool { source == "gmail" || source == "microsoft" }
  var endpoint: String { account.map { MailEndpoint.account($0.routeRef) } ?? "" }
  /// The web offers every mailbox a person may write from, and only for an email that answers nothing.
  var senders: [MailAccountItem] { accounts.filter { $0.canCompose && $0.status == "active" } }
  var canSwitchSender: Bool {
    phase == .editing && target.threadID == nil && target.draftID == nil && target.agentCardID == nil
      && content.live.isEmpty && !busy && senders.count > 1
  }
  var uploading: Bool { pendingFiles.contains { $0.failed == nil } }
  /// A draft the composer itself put in Gmail or Microsoft 365 is still the person's to keep or discard.
  private var createdDraft: Bool { target.draftID == nil && receipt.draftID != nil }
  var hasEdits: Bool { phase == .editing && (content != baseline || createdDraft || !pendingFiles.isEmpty) }
  var canSend: Bool {
    phase == .editing && account?.canSend == true && !busy && pendingFiles.isEmpty && !media.blocked
  }

  func set(_ next: MailComposeContent) {
    hydrating = true
    content = next
    hydrating = false
  }

  // MARK: Opening

  func load() async {
    let id = UUID()
    loadID = id
    phase = .loading
    error = nil
    do {
      let rows = try await api.get(MailEndpoint.accounts)
      guard loadID == id, api.isActive else { return }
      let list = rows.items.compactMap { MailAccountItem(value: $0) }
      accounts = list
      guard let chosen = sender(in: list) else {
        let noOne = list.isEmpty ? "mail.noAccounts" : "mail.draftUnavailable"
        phase = .refused(mailText(target.account == nil ? noOne : "mail.accountMissing"))
        return
      }
      account = chosen
      guard chosen.canCompose else {
        phase = .refused(mailText("mail.draftUnavailable"))
        return
      }
      let store = MailComposeDraftStore(api: api, account: chosen.routeRef, target: target)
      self.store = store
      receipt = try store.readReceipt() ?? MailSendReceipt(draftID: target.draftID)
      if try await !admitReceipt(store, id: id) { return }
      let opened = try await opening()
      guard loadID == id, api.isActive, let opened else { return }
      baseline = opened
      var next = opened
      if let stored = try store.readDraft() { next.apply(stored) }
      set(next)
      pendingFiles = []
      phase = .editing
      reviewMedia()
    } catch {
      guard loadID == id, !Task.isCancelled else { return }
      phase = .failed(mailText(loadFailure))
    }
  }

  private var loadFailure: String {
    if target.agentCardID != nil { return "mail.draftGone" }
    if target.replies { return "mail.loadConversationError" }
    return target.draftID == nil && receipt.draftID == nil ? "mail.accountsError" : "compose.gmailDraftLoadFailed"
  }

  /// The mailbox named by the address, or the one holding an unsent email, or the first a person may write from.
  private func sender(in list: [MailAccountItem]) -> MailAccountItem? {
    if let ref = target.account { return list.first { $0.routeRef == ref } }
    let open = list.filter(\.canCompose)
    let unsent = open.first { row in
      let store = MailComposeDraftStore(api: api, account: row.routeRef, target: target)
      return (try? store.readDraft()) != nil || (try? store.readReceipt())?.finished == false
    }
    return unsent ?? open.first { $0.canSend && $0.status == "active" } ?? open.first
  }

  /// False when the receipt, not an editor, is what there is to show.
  private func admitReceipt(_ store: MailComposeDraftStore, id: UUID) async throws -> Bool {
    if receipt.editing, receipt.actionID != nil { receipt.state = "checking" }
    if receipt.editing, receipt.updating != true { return true }
    if let action = receipt.action, !receipt.finished {
      let found = try? await readAction(action)
      guard loadID == id else { return false }
      if let found { take(found) }
      // Asked again below until it is known. An unanswered question never puts the text back to be sent.
      else if receipt.editing { receipt.state = "updating" }
    } else if receipt.state == "checking" { receipt.state = "delivery_unknown" }
    if receipt.finished, !target.once {
      // This address meant an email that has left. Opening it again is a new one.
      try store.clear()
      receipt = MailSendReceipt()
    } else { try store.save(receipt) }
    if receipt.editing { return true }
    phase = .outcome
    return false
  }

  // MARK: Keeping what is written

  private func edited() {
    guard phase == .editing, !hydrating else { return }
    error = nil
    savedAt = nil
    persist()
    reviewMedia()
    scheduleAutosave()
  }

  func persist() {
    guard let store, api.isActive, phase == .editing else { return }
    do {
      try store.save(content.stored(since: baseline, keepsFiles: source != "gmail" && content.fileCount > 0))
      storageError = false
    } catch { storageError = true }
  }

  func scheduleAutosave() {
    autosave?.cancel()
    guard hasProviderDraft, phase == .editing else { return }
    autosave = Task { [weak self] in
      try? await Task.sleep(for: .milliseconds(1500))
      guard !Task.isCancelled, let self, self.phase == .editing, !self.busy, self.pendingFiles.isEmpty,
        !self.draftConflict, self.content.canBeSaved, self.content != self.baseline else { return }
      // What is written is already kept on this phone; Send says why the mailbox would not take it.
      _ = try? await self.saveProviderDraft()
    }
  }

  func reviewMedia() {
    mediaCheck?.cancel()
    let text = content.message
    // Pictures and shared documents travel with mail sent through a mailbox's own server.
    guard source == "mailbox", MailMediaReview.concerns(text) else { media = MailMediaReview(); return }
    media.checking = true
    mediaCheck = Task { [weak self, api] in
      do {
        try await Task.sleep(for: .milliseconds(350))
        let answer = try await api.get("/api/v1/comms/email-media/check", "POST", ["body": text])
        guard !Task.isCancelled else { return }
        self?.media = MailMediaReview(answer)
      } catch {
        guard !Task.isCancelled else { return }
        self?.media = MailMediaReview(failed: true)
      }
    }
  }

  /// An unsent email moves with the mailbox it is now written from.
  func selectSender(_ key: String) async {
    guard canSwitchSender, let next = senders.first(where: { $0.key == key }), next.key != account?.key else { return }
    autosave?.cancel()
    if let running = saving { _ = try? await running.value }
    guard canSwitchSender else { return }
    let other = MailComposeDraftStore(api: api, account: next.routeRef, target: target)
    let held = (try? other.readReceipt()) ?? MailSendReceipt()
    if (try? other.readDraft()) != nil || !held.editing || held.draftID != nil {
      // That mailbox already holds an unsent email of its own. It is shown, never written over, and
      // this one stays kept where it is.
      persist()
      target.account = next.routeRef
      await load()
      return
    }
    removeCreatedDraft()
    try? store?.clear()
    account = next
    store = other
    receipt = held
    saved = nil
    draftConflict = false
    baseline = MailComposeContent()
    persist()
    reviewMedia()
    scheduleAutosave()
  }

  func discard() {
    autosave?.cancel()
    mediaCheck?.cancel()
    let written = saving
    phase = .loading
    try? store?.clear()
    Task {
      // A save on its way would put back what is being discarded.
      if let written { _ = try? await written.value }
      removeCreatedDraft()
      try? store?.clear()
    }
  }

  private func removeCreatedDraft() {
    guard createdDraft, receipt.editing, let draft = receipt.draftID else { return }
    let path = source == "gmail" ? "/api/v1/comms/gmail/drafts/" : endpoint + "/drafts/"
    Task { [api] in _ = try? await api.get(path + ChatPath.encodedRouteSegment(draft), "DELETE") }
  }

  /// After "I checked Sent": the old email is done with, whatever became of it.
  func startNew() async {
    if target.once { settleForGood("acknowledged") } else { try? store?.clear() }
    target = ChatPath.MailComposeRouteTarget(account: account?.routeRef, folder: target.folder)
    receipt = MailSendReceipt()
    await load()
  }

  /// An email sent before this composer was opened has left. What was opened here can be written now.
  func follow() async {
    try? store?.clear()
    receipt = MailSendReceipt()
    announce()
    await load()
  }

  private func watch() {
    watching?.cancel()
    watching = Task { [weak self] in await self?.observe() }
  }

  /// Going away stops the questions. The stored receipt asks them again when the email is reopened.
  func suspend() {
    watching?.cancel()
    mediaCheck?.cancel()
  }

  func resume() {
    if phase == .outcome { watch() } else if phase == .editing { reviewMedia() }
  }

  private func settleForGood(_ state: String) {
    if receipt.state != "sent" { receipt.state = state }
    try? store?.clearDraft()
    try? store?.save(receipt)
  }

  func finish() {
    autosave?.cancel()
    if target.once { settleForGood("sent") } else { try? store?.clear() }
    announce()
    closed = true
  }

  private func announce() {
    UINotificationFeedbackGenerator().notificationOccurred(.success)
    NotificationCenter.default.post(name: .nessieMailDidMutate, object: nil, userInfo: ["origin": "compose"])
    onSent?()
  }
}

import SwiftUI
import UIKit

/// One open conversation, the mailbox it is in, and what can be done with it.
@MainActor
final class MailThreadStore: ObservableObject {
  @Published private(set) var conversation: MailConversationItem?
  @Published private(set) var account: MailAccountItem?
  @Published private(set) var failed = false
  @Published private(set) var readError: String?
  @Published private(set) var organiseError: String?
  @Published private(set) var organising = false
  @Published private(set) var flagged = false
  @Published private(set) var unread = false
  /// The person's own addresses, lower-cased.
  @Published private(set) var own: Set<String> = []

  let api: ChatAPI
  let accountRef: ChatPath.MailAccountRouteRef
  let threadID: String
  let folder: String?
  private var login = ""
  /// The messages already reported as read. New ones that arrive while the conversation is open are read too.
  private var reported: [String] = []
  private var reading = false
  private var heardMail = false

  init(api: ChatAPI, accountRef: ChatPath.MailAccountRouteRef, threadID: String, folder: String?) {
    self.api = api
    self.accountRef = accountRef
    self.threadID = threadID
    self.folder = folder
    takeRow()
  }

  var source: MailBridgeSource {
    MailBridgeSource(api: api, mailbox: accountRef, thread: threadID, folder: folder)
  }

  /// Newest first, as they are read.
  var messages: [MailMessageItem] { (conversation?.messages ?? []).reversed() }

  var latest: MailMessageItem? { conversation?.messages.last }

  var subject: String {
    let subjects = [conversation?.messages.last?.subject, conversation?.messages.first?.subject]
    return subjects.compactMap { $0 }.first { !$0.isEmpty } ?? ""
  }

  var listed: MailThreadItem? { MailListedRows.row(accountRef, threadID, api) }

  /// The first file of the conversation Finance would take.
  var receipt: (message: MailMessageItem, file: Int)? {
    for message in conversation?.messages ?? [] {
      if let file = message.attachments.first(where: \.isFinanceEligible) { return (message, file.index) }
    }
    return nil
  }

  func isOwn(_ message: MailMessageItem) -> Bool {
    message.providerSent || own.contains(message.senderEmail ?? "")
  }

  func answersMore(_ message: MailMessageItem) -> Bool {
    guard let address = account?.address else { return false }
    return MailRecipients.reply(to: message, own: address, all: true).count
      > MailRecipients.reply(to: message, own: address, all: false).to.count
  }

  func load() async {
    async let mailbox: Void = loadAccount()
    await loadConversation()
    await mailbox
  }

  /// Whether an event of the person's stream changes this page. Only mail in this mailbox can change the
  /// conversation; anything else about it changes what may be done here.
  func concerns(_ event: String, _ data: ChatValue) -> Bool {
    if event == "connected" {
      if !reading { heardMail = true }
      return !reading
    }
    guard let news = MailNews(event, data), news.concerns(accountRef) else { return false }
    if news.accessEnded { MailComposeDraftStore.forgetDrafts(api: api, account: accountRef) }
    if news.changesConversations { heardMail = true }
    return true
  }

  func catchUp() async {
    let conversationToo = heardMail
    heardMail = false
    if conversationToo { await load() } else { await loadAccount() }
  }

  private func loadConversation() async {
    guard api.isActive else { return }
    reading = true
    defer { reading = false }
    do {
      let answer = try await api.readMail(MailEndpoint.thread(accountRef, threadID, folder: folder))
      guard !Task.isCancelled, api.isActive else { return }
      conversation = MailConversationItem(value: answer)
      failed = conversation == nil
      takeRow()
      await markRead()
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if chatAccessLost(error) { conversation = nil }
      failed = true
      // A sign-in that ended marks the mailbox on the server: reading it again is what lets the page
      // say Reconnect instead of a bare failure.
      await loadAccount()
    }
  }

  func loadAccount() async {
    async let list = try? api.get(MailEndpoint.accounts)
    if login.isEmpty { login = (try? await api.get("/api/auth/me"))?["user"]["email"].text.lowercased() ?? "" }
    guard let rows = await list?.items, !Task.isCancelled, api.isActive else { return }
    let accounts = rows.compactMap { MailAccountItem(value: $0) }
    account = accounts.first { $0.routeRef == accountRef }
    own = Set(accounts.filter { $0.isPersonal || $0.routeRef == accountRef }.map { $0.address.lowercased() } + [login])
      .filter { !$0.isEmpty }
  }

  private func takeRow() {
    guard let row = listed else { return }
    flagged = row.flagged
    unread = row.unread
  }

  private func markRead() async {
    guard let messages = conversation?.messages, !messages.isEmpty, api.isActive else { return }
    let ids = messages.map(\.id)
    guard ids != reported else { return }
    // Noted even when there is nothing to tell: what the person marks unread later stays unread. Mail that
    // arrives while the conversation is open is newer than the row it was opened from, so it is always told.
    let opening = reported.isEmpty
    reported = ids
    if opening, let listed, !listed.unread { return }
    var body: [String: Any] = ["messageIds": Array(NSOrderedSet(array: ids).array.prefix(200))]
    if let folder, !folder.isEmpty { body["folder"] = folder }
    do {
      _ = try await api.page(MailEndpoint.thread(accountRef, threadID, folder: nil) + "/read", "POST", body)
      readError = nil
      settle(.markRead)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      let words = mailText("mail.markReadError")
      let failure = error as? ChatFailure
      readError = failure?.code == "PROVIDER_FAILED" || failure?.status == 403
        ? words : chatFormRefusal(error, fallback: words)
    }
  }

  /// Whether the server confirmed the change. An answer that does not name the conversation changed nothing.
  func organise(_ action: MailOrganiseAction, destination: String? = nil) async -> Bool {
    guard api.isActive, !organising else { return false }
    organising = true
    organiseError = nil
    defer { organising = false }
    var refusal = mailText("mail.actions.organiseFailed")
    var changed: Set<String> = []
    do {
      changed = try await api.organiseMail(
        accountRef, folder: folder, threads: [threadID], action: action, destination: destination)
    } catch { refusal = chatFormRefusal(error, fallback: refusal) }
    guard api.isActive else { return false }
    guard changed.contains(threadID) else {
      organiseError = refusal
      UINotificationFeedbackGenerator().notificationOccurred(.error)
      return false
    }
    if action.removes {
      UIImpactFeedbackGenerator(style: .light).impactOccurred()
    } else {
      UISelectionFeedbackGenerator().selectionChanged()
    }
    settle(action)
    return true
  }

  private func settle(_ action: MailOrganiseAction) {
    switch action {
    case .flag: flagged = true
    case .unflag: flagged = false
    case .markRead: unread = false
    case .markUnread: unread = true
    case .archive, .trash, .move: break
    }
    MailListedRows.apply(action, accountRef, threadID, api)
    NotificationCenter.default.post(name: .nessieMailDidMutate, object: nil, userInfo: ["origin": "thread"])
  }

  func folders(_ mailbox: ChatPath.MailAccountRouteRef) async throws -> [MailFolderItem] {
    let answer = try await api.readMail(MailEndpoint.account(mailbox) + "/folders")
    return answer["folders"].items.compactMap {
      MailFolderItem(value: $0, accountID: mailbox.accountID, source: mailbox.source)
    }
  }
}

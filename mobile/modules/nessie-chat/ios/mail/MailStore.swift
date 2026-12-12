import Foundation
import UIKit

struct MailRSVPResult: Equatable {
  struct Conflict: Identifiable, Equatable {
    let title: String
    let start: String
    let end: String
    var id: String { title + "|" + start }
  }

  let messageID: String
  let status: String
  let dispatchedVia: String
  let conflicts: [Conflict]
}

@MainActor
final class MailInboxStore: ObservableObject {
  @Published var accounts: [MailAccountItem] = []
  @Published var selectedAccount: ChatPath.MailAccountRouteRef?
  @Published var selectedFolder: String
  @Published var folders: [MailFolderItem] = []
  @Published var filter: MailFilterTab
  @Published var search = MailSearchQuery()
  @Published var threads: [MailThreadItem] = []
  @Published var nextCursor: String?
  @Published var loading = false
  @Published var loadingMore = false
  @Published var error: String?
  @Published var selectedCompositeIDs: Set<String> = []
  @Published var isEditing = false

  let api: ChatAPI
  private var loadGeneration = 0
  private var mutationObserver: NSObjectProtocol?

  init(
    api: ChatAPI,
    account: ChatPath.MailAccountRouteRef? = nil,
    folder: String? = nil,
    filter: MailFilterTab = .all
  ) {
    self.api = api
    self.selectedAccount = account
    self.selectedFolder = folder?.isEmpty == false ? folder! : "INBOX"
    self.filter = filter
    self.mutationObserver = NotificationCenter.default.addObserver(
      forName: .nessieMailDidMutate, object: nil, queue: .main
    ) { [weak self] note in
      let origin = note.userInfo?["origin"] as? String
      guard origin != "inbox" else { return }
      Task { @MainActor in await self?.reload(silent: true) }
    }
  }

  deinit {
    if let mutationObserver {
      NotificationCenter.default.removeObserver(mutationObserver)
    }
  }

  var currentAccount: MailAccountItem? {
    guard let selectedAccount else { return nil }
    return accounts.first { $0.source == selectedAccount.source && $0.id == selectedAccount.accountID }
  }

  var title: String {
    guard let selectedAccount else { return L("All Inboxes") }
    if let folderItem = folders.first(where: { $0.id == selectedFolder }) {
      return folderItem.localizedTitle
    }
    if selectedFolder.uppercased() == "INBOX" {
      return currentAccount?.displayLabel ?? L("Inbox")
    }
    return selectedFolder
  }

  var subtitle: String? {
    guard selectedAccount != nil, let account = currentAccount else { return nil }
    if selectedFolder.uppercased() != "INBOX" {
      return account.displayLabel
    }
    return account.address != account.displayLabel ? account.address : nil
  }

  var selectedThreads: [MailThreadItem] {
    threads.filter { selectedCompositeIDs.contains($0.compositeID) }
  }

  func select(account: ChatPath.MailAccountRouteRef?, folder: String? = nil) async {
    selectedAccount = account
    selectedFolder = folder?.isEmpty == false ? folder! : "INBOX"
    selectedCompositeIDs.removeAll()
    isEditing = false
    await loadFolders()
    await reload()
  }

  func selectFolder(_ folderID: String) async {
    selectedFolder = folderID
    selectedCompositeIDs.removeAll()
    isEditing = false
    await reload()
  }

  func loadInitial() async {
    await loadAccounts()
    await loadFolders()
    await reload()
  }

  func loadAccounts() async {
    do {
      async let rawAccounts = api.get("/api/v1/comms/mail/accounts")
      async let rawSummary = try? api.get("/api/v1/comms/mail/accounts/summary")
      let (accountsVal, summaryVal) = try await (rawAccounts, rawSummary)
      let summaryByKey = Dictionary(
        (summaryVal?["accounts"].items ?? []).map { ($0["source"].text + ":" + $0["accountId"].text, $0) },
        uniquingKeysWith: { a, _ in a }
      )
      self.accounts = accountsVal.items.compactMap { item in
        let key = item["source"].text + ":" + item.id
        return MailAccountItem(value: item, summary: summaryByKey[key])
      }
    } catch {
      if accounts.isEmpty { self.error = error.localizedDescription }
    }
  }

  func loadFolders() async {
    guard let account = selectedAccount else {
      folders = []
      return
    }
    let src = encodedSegment(account.source)
    let id = encodedSegment(account.accountID)
    guard let val = try? await api.get("/api/v1/comms/mail/accounts/\(src)/\(id)/folders") else { return }
    folders = val["folders"].items.compactMap {
      MailFolderItem(value: $0, accountID: account.accountID, source: account.source)
    }
  }

  func folders(for account: ChatPath.MailAccountRouteRef) async -> [MailFolderItem] {
    if account == selectedAccount, !folders.isEmpty { return folders }
    let src = encodedSegment(account.source)
    let id = encodedSegment(account.accountID)
    guard let val = try? await api.get("/api/v1/comms/mail/accounts/\(src)/\(id)/folders") else { return [] }
    return val["folders"].items.compactMap {
      MailFolderItem(value: $0, accountID: account.accountID, source: account.source)
    }
  }

  func reload(silent: Bool = false) async {
    await load(append: false, silent: silent)
  }

  func loadMore() async {
    guard !loadingMore, nextCursor != nil else { return }
    await load(append: true, silent: true)
  }

  private func load(append: Bool, silent: Bool) async {
    guard api.isActive else { return }
    if append {
      loadingMore = true
    } else {
      loadGeneration += 1
      if !silent || threads.isEmpty { loading = true }
    }
    let gen = loadGeneration
    defer {
      if append { loadingMore = false } else if gen == loadGeneration { loading = false }
    }

    var components = URLComponents()
    if let account = selectedAccount {
      components.percentEncodedPath = "/api/v1/comms/mail/accounts/\(encodedSegment(account.source))/\(encodedSegment(account.accountID))/threads"
    } else {
      components.path = "/api/v1/comms/mail/inbox/threads"
    }
    let query = search.queryItems(
      filter: filter,
      folder: selectedAccount != nil ? selectedFolder : nil,
      account: selectedAccount,
      cursor: append ? nextCursor : nil
    )
    ChatPath.setFormQuery(query, on: &components)
    guard let path = components.string else { return }
    do {
      let page = try await api.get(path)
      guard gen == loadGeneration, !Task.isCancelled else { return }
      let fallback = currentAccount
      let parsed = page["items"].items.compactMap {
        MailThreadItem(value: $0, fallbackAccount: fallback, fallbackFolder: selectedAccount != nil ? selectedFolder : nil)
      }
      var seen = Set<String>()
      threads = ((append ? threads : []) + parsed).filter { seen.insert($0.compositeID).inserted }
      let next = page["nextCursor"].text
      nextCursor = next.isEmpty ? nil : next
      error = nil
    } catch is CancellationError {
    } catch {
      guard gen == loadGeneration, !Task.isCancelled else { return }
      self.error = error.localizedDescription
    }
  }

  func toggleSelection(_ item: MailThreadItem) {
    UISelectionFeedbackGenerator().selectionChanged()
    if selectedCompositeIDs.contains(item.compositeID) {
      selectedCompositeIDs.remove(item.compositeID)
    } else {
      selectedCompositeIDs.insert(item.compositeID)
    }
  }

  func organise(threads targets: [MailThreadItem], action: String, targetFolder: String? = nil) async {
    guard !targets.isEmpty, api.isActive else { return }
    let snapshot = self.threads
    let targetKeys = Set(targets.map(\.compositeID))

    switch action {
    case "mark_read", "mark_unread":
      UISelectionFeedbackGenerator().selectionChanged()
      for index in self.threads.indices where targetKeys.contains(self.threads[index].compositeID) {
        self.threads[index].unread = (action == "mark_unread")
      }
    case "flag", "unflag":
      UISelectionFeedbackGenerator().selectionChanged()
      for index in self.threads.indices where targetKeys.contains(self.threads[index].compositeID) {
        self.threads[index].flagged = (action == "flag")
      }
    case "archive", "trash", "move":
      UIImpactFeedbackGenerator(style: .light).impactOccurred()
      if targetFolder == nil || targetFolder != selectedFolder {
        self.threads.removeAll { targetKeys.contains($0.compositeID) }
      }
    default:
      break
    }
    selectedCompositeIDs.subtract(targetKeys)

    struct GroupKey: Hashable {
      let source: String
      let accountID: String
      let folder: String?
    }

    let grouped = Dictionary(grouping: targets) { item -> GroupKey in
      let src = item.accountRef?.source ?? selectedAccount?.source ?? ""
      let acc = item.accountRef?.accountID ?? selectedAccount?.accountID ?? ""
      let fld = item.folder ?? (selectedAccount != nil ? selectedFolder : nil)
      return GroupKey(source: src, accountID: acc, folder: fld)
    }

    do {
      for (key, groupItems) in grouped where !key.source.isEmpty && !key.accountID.isEmpty {
        var body: [String: Any] = [
          "threadIds": groupItems.map(\.id),
          "action": action,
        ]
        if let folder = key.folder, !folder.isEmpty { body["folder"] = folder }
        if let targetFolder, !targetFolder.isEmpty { body["targetFolder"] = targetFolder }
        let src = encodedSegment(key.source)
        let acc = encodedSegment(key.accountID)
        _ = try await api.page("/api/v1/comms/mail/accounts/\(src)/\(acc)/threads/organise", "POST", body)
      }
      error = nil
      NotificationCenter.default.post(name: .nessieMailDidMutate, object: nil, userInfo: ["origin": "inbox"])
    } catch {
      self.threads = snapshot
      self.error = error.localizedDescription
    }
  }

  private func encodedSegment(_ value: String) -> String {
    ChatPath.encodedRouteSegment(value)
  }
}

@MainActor
final class MailThreadStore: ObservableObject {
  @Published var conversation: MailConversationItem?
  @Published var account: MailAccountItem?
  @Published var folders: [MailFolderItem] = []
  @Published var teamUsers: [ChatValue] = []
  @Published var loading = false
  @Published var error: String?
  @Published var rsvpResult: MailRSVPResult?
  @Published var rsvpError: String?
  @Published var busyRSVP = false

  let api: ChatAPI
  let accountRef: ChatPath.MailAccountRouteRef
  let threadID: String
  let folder: String?
  private var didMarkRead = false

  init(api: ChatAPI, accountRef: ChatPath.MailAccountRouteRef, threadID: String, folder: String?) {
    self.api = api
    self.accountRef = accountRef
    self.threadID = threadID
    self.folder = folder
  }

  private var baseAccountPath: String {
    "/api/v1/comms/mail/accounts/\(encoded(accountRef.source))/\(encoded(accountRef.accountID))"
  }

  private var threadPath: String {
    var components = URLComponents()
    components.percentEncodedPath = "\(baseAccountPath)/threads/\(encoded(threadID))"
    if let folder, !folder.isEmpty {
      ChatPath.setFormQuery([URLQueryItem(name: "folder", value: folder)], on: &components)
    }
    return components.string ?? components.percentEncodedPath
  }

  func load(force: Bool = false) async {
    guard api.isActive else { return }
    if conversation == nil || force { loading = true }
    defer { loading = false }
    do {
      async let convData = api.get(threadPath)
      async let accountsData = try? api.get("/api/v1/comms/mail/accounts")
      async let foldersData = try? api.get("\(baseAccountPath)/folders")
      async let usersData = try? api.get("/api/v1/identity/users")

      let conv = try await convData
      guard !Task.isCancelled else { return }
      self.conversation = MailConversationItem(value: conv)
      if let accs = await accountsData?.items {
        let matched = accs.first { $0.id == accountRef.accountID && $0["source"].text == accountRef.source }
        self.account = matched.flatMap { MailAccountItem(value: $0) }
      }
      if let flds = await foldersData?["folders"].items {
        self.folders = flds.compactMap {
          MailFolderItem(value: $0, accountID: accountRef.accountID, source: accountRef.source)
        }
      }
      if let users = await usersData?.items {
        self.teamUsers = users
      }
      self.error = nil
      await markReadIfNeeded()
    } catch is CancellationError {
    } catch {
      self.error = error.localizedDescription
    }
  }

  func markReadIfNeeded() async {
    guard !didMarkRead, let messages = conversation?.messages, !messages.isEmpty, api.isActive else { return }
    didMarkRead = true
    var seen = Set<String>()
    let ids = messages.map(\.id).filter { seen.insert($0).inserted }.prefix(200)
    guard !ids.isEmpty else { return }
    var body: [String: Any] = ["messageIds": Array(ids)]
    if let folder, !folder.isEmpty { body["folder"] = folder }
    do {
      _ = try await api.page("\(baseAccountPath)/threads/\(encoded(threadID))/read", "POST", body)
      NotificationCenter.default.post(name: .nessieMailDidMutate, object: nil, userInfo: ["origin": "thread"])
    } catch {
      // Marking read on open is best-effort; do not block reading the email.
    }
  }

  func organise(action: String, targetFolder: String? = nil) async -> Bool {
    guard api.isActive else { return false }
    var body: [String: Any] = [
      "threadIds": [threadID],
      "action": action,
    ]
    if let folder, !folder.isEmpty { body["folder"] = folder }
    if let targetFolder, !targetFolder.isEmpty { body["targetFolder"] = targetFolder }
    do {
      _ = try await api.page("\(baseAccountPath)/threads/organise", "POST", body)
      if action == "flag" || action == "unflag" || action == "mark_unread" || action == "mark_read" {
        UISelectionFeedbackGenerator().selectionChanged()
      } else {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
      }
      NotificationCenter.default.post(name: .nessieMailDidMutate, object: nil, userInfo: ["origin": "thread"])
      return true
    } catch {
      self.error = error.localizedDescription
      return false
    }
  }

  func respondToInvite(messageID: String, inviteUID: String?, response: String) async {
    guard api.isActive, !busyRSVP else { return }
    busyRSVP = true
    rsvpError = nil
    defer { busyRSVP = false }
    var body: [String: Any] = [
      "messageId": messageID,
      "response": response,
    ]
    if let folder, !folder.isEmpty { body["folder"] = folder }
    if let inviteUID, !inviteUID.isEmpty { body["inviteUid"] = inviteUID }
    do {
      let res = try await api.get("\(baseAccountPath)/threads/\(encoded(threadID))/calendar-rsvp", "POST", body)
      let status = res["status"].text
      let via = res["dispatchedVia"].text
      let conflicts = res["conflicts"].items.map {
        MailRSVPResult.Conflict(title: $0["title"].text, start: $0["start"].text, end: $0["end"].text)
      }
      if var conv = conversation, let idx = conv.messages.firstIndex(where: { $0.id == messageID }),
         var invite = conv.messages[idx].calendarInvite {
        invite.status = status.isEmpty ? invite.status : status
        conv.messages[idx].calendarInvite = invite
        conversation = conv
      }
      rsvpResult = MailRSVPResult(messageID: messageID, status: status, dispatchedVia: via, conflicts: conflicts)
      UISelectionFeedbackGenerator().selectionChanged()
    } catch {
      rsvpError = error.localizedDescription
    }
  }

  private func encoded(_ value: String) -> String {
    ChatPath.encodedRouteSegment(value)
  }
}

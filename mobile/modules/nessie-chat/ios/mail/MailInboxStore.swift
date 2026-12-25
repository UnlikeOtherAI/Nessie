import SwiftUI
import UIKit

/// A mailbox All Inboxes could not read just now.
struct MailDegradedAccount: Identifiable, Hashable {
  let ref: ChatPath.MailAccountRouteRef
  let label: String
  let reason: String
  var id: String { ref.source + ":" + ref.accountID }

  private static let reasons: Set<String> = [
    "needs_reauthorization", "disabled", "no_read_access", "rate_limited", "timeout", "stale_cursor",
    "unsupported_filter", "unavailable", "upstream_error"
  ]

  init?(value: ChatValue) {
    guard !value["accountId"].text.isEmpty, !value["source"].text.isEmpty else { return nil }
    ref = ChatPath.MailAccountRouteRef(source: value["source"].text, accountID: value["accountId"].text)
    label = value["label"].text
    reason = value["reason"].text
  }

  var sentence: String {
    label + ": " + mailText("inbox.degradedReasons." + (Self.reasons.contains(reason) ? reason : "unknown"))
  }
}

@MainActor
final class MailInboxStore: ObservableObject {
  @Published private(set) var accounts: [MailAccountItem] = []
  /// Nil until the first answer: no mailbox is not the same as no answer yet.
  @Published private(set) var accountsLoaded = false
  @Published private(set) var accountsFailed = false
  @Published var selectedAccount: ChatPath.MailAccountRouteRef?
  @Published var selectedFolder: String
  @Published private(set) var folders: [MailFolderItem] = []
  @Published var filter: MailFilterTab
  /// What is being typed. It is searched for when the person says so, never on each key.
  @Published var typed = MailSearchQuery()
  @Published private(set) var search = MailSearchQuery()
  @Published private(set) var threads: [MailThreadItem] = [] {
    didSet { MailListedRows.note(threads, in: selectedAccount, api) }
  }
  @Published private(set) var degraded: [MailDegradedAccount] = []
  @Published private(set) var nextCursor: String?
  @Published private(set) var loading = true
  @Published private(set) var loadingMore = false
  @Published private(set) var failed = false
  @Published private(set) var moreFailed = false
  @Published var organiseFailure: MailOrganiseFailure?
  @Published var selectedCompositeIDs: Set<String> = []
  @Published var isEditing = false

  let api: ChatAPI
  private var generation = 0
  private var pagesLoaded = 0
  /// Rows an action has just taken away: a list read before the server is done would bring them back.
  private var leaving: Set<String> = []
  /// Changes being told to the server. Each ends with a reading of its own.
  private var organising = 0
  private var reading = 0
  /// What was heard since the last reading: mail that belongs in this list, or only another mailbox's.
  private var heardHere = false
  private var heardElsewhere = false
  private var folderReads: [ChatPath.MailAccountRouteRef: (at: Date, folders: [MailFolderItem])] = [:]
  private var mutationObserver: NSObjectProtocol?

  init(
    api: ChatAPI, account: ChatPath.MailAccountRouteRef? = nil, folder: String? = nil, filter: MailFilterTab = .all
  ) {
    self.api = api
    self.selectedAccount = account
    self.selectedFolder = Self.folder(folder)
    self.filter = filter
    self.mutationObserver = NotificationCenter.default.addObserver(
      forName: .nessieMailDidMutate, object: nil, queue: .main
    ) { [weak self] note in
      guard note.userInfo?["origin"] as? String != "inbox" else { return }
      Task { @MainActor in await self?.refresh() }
    }
  }

  deinit {
    if let mutationObserver { NotificationCenter.default.removeObserver(mutationObserver) }
  }

  /// A mailbox opens on its inbox.
  static func folder(_ name: String?) -> String { name.flatMap { $0.isEmpty ? nil : $0 } ?? "INBOX" }

  var currentAccount: MailAccountItem? { selectedAccount.flatMap(account) }

  func account(_ ref: ChatPath.MailAccountRouteRef) -> MailAccountItem? { accounts.first { $0.routeRef == ref } }

  /// Mail from here on needs a mailbox that may be read.
  private var readable: Bool {
    guard let selectedAccount else { return !accountsLoaded || accounts.contains(where: \.canRead) }
    return account(selectedAccount)?.canRead ?? !accountsLoaded
  }

  var title: String {
    guard selectedAccount != nil else { return mailText("inbox.allInboxes") }
    if selectedFolder.uppercased() == "INBOX" { return currentAccount?.displayLabel ?? mailText("mail.mail") }
    return folders.first { $0.id == selectedFolder }?.localizedTitle ?? selectedFolder
  }

  var emptyText: String {
    if !search.isEmpty { return mailText("mail.emptySearch") }
    switch filter {
    case .all: return mailText("mail.emptyAll")
    case .unread: return mailText("mail.emptyUnread")
    case .flagged: return mailText("mail.filters.emptyFlagged")
    case .files: return mailText("mail.filters.emptyFiles")
    }
  }

  var selectedThreads: [MailThreadItem] { threads.filter { selectedCompositeIDs.contains($0.compositeID) } }

  func folder(of thread: MailThreadItem) -> String? {
    thread.folder ?? (selectedAccount == nil ? nil : selectedFolder)
  }

  func applySearch() async {
    search = typed
    endEditing()
    await reload()
  }

  func select(account: ChatPath.MailAccountRouteRef?, folder: String? = nil) async {
    if account != selectedAccount {
      // What was looked for in one mailbox is not asked of the next.
      typed = MailSearchQuery()
      search = typed
    }
    selectedAccount = account
    selectedFolder = Self.folder(folder)
    startOver()
    async let names: Void = loadFolders()
    await reload()
    await names
  }

  func selectFolder(_ folderID: String) async {
    selectedFolder = folderID
    startOver()
    await reload()
  }

  private func startOver() {
    endEditing()
    threads = []
    degraded = []
    nextCursor = nil
    organiseFailure = nil
  }

  func endEditing() {
    selectedCompositeIDs.removeAll()
    isEditing = false
  }

  func loadInitial() async {
    await loadAccounts()
    async let names: Void = loadFolders()
    await reload()
    await names
  }

  /// The page came on screen: read from the start once, and brought up to date where it stands after that.
  func appear() async {
    reading += 1
    defer { reading -= 1 }
    if pagesLoaded == 0 { await loadInitial() } else { await refreshAll() }
  }

  /// Everything on the page again, without moving it.
  func refreshAll() async {
    await loadAccounts()
    async let names: Void = loadFolders(starting: false)
    await refresh()
    await names
  }

  /// Whether an event of the person's stream changes this page, as the web's mail facade decides it.
  func concerns(_ event: String, _ data: ChatValue) -> Bool {
    // A reading that is on its way already has what the stream could not have told.
    if event == "connected" {
      if reading == 0 { heardHere = true }
      return reading == 0
    }
    guard let news = MailNews(event, data) else { return false }
    if news.accessEnded, let mailbox = news.mailbox {
      MailComposeDraftStore.forgetDrafts(api: api, account: mailbox)
    }
    if let mailbox = news.mailbox { folderReads[mailbox] = nil } else { folderReads = [:] }
    if news.concerns(selectedAccount) { heardHere = true } else { heardElsewhere = true }
    return true
  }

  /// Another mailbox's mail changes its count and its state only.
  func catchUp() async {
    let accountsOnly = heardElsewhere && !heardHere
    heardHere = false
    heardElsewhere = false
    guard organising == 0 else { return }
    if accountsOnly { await loadAccounts() } else { await refreshAll() }
  }

  func loadAccounts() async {
    do {
      async let rows = api.get(MailEndpoint.accounts)
      async let counts = try? api.get(MailEndpoint.accounts + "/summary")
      let (list, summary) = try await (rows, counts)
      guard case .array = list else { throw URLError(.badServerResponse) }
      let summaries = Dictionary(
        (summary?["accounts"].items ?? []).map { ($0["source"].text + ":" + $0["accountId"].text, $0) },
        uniquingKeysWith: { first, _ in first }
      )
      accounts = ClientsMailboxOrder.apply(list.items, api: api).compactMap {
        MailAccountItem(value: $0, summary: summaries[$0["source"].text + ":" + $0.id])
      }
      accountsLoaded = true
      accountsFailed = false
      let open = Set(accounts.filter(\.canRead).map(\.routeRef))
      threads.removeAll { row in row.accountRef.map { !open.contains($0.routeRef) } ?? false }
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      accountsFailed = true
    }
  }

  private func loadFolders(starting: Bool = true) async {
    if starting { folders = [] }
    guard let account = selectedAccount, readable else { return }
    guard let found = try? await folders(for: account), account == selectedAccount else { return }
    folders = found
  }

  /// A mailbox's folders, read again after a minute, as on the web.
  func folders(for account: ChatPath.MailAccountRouteRef, fresh: Bool = false) async throws -> [MailFolderItem] {
    if !fresh, let held = folderReads[account], Date().timeIntervalSince(held.at) < 60 { return held.folders }
    let answer = try await api.readMail(MailEndpoint.account(account) + "/folders")
    let found = answer["folders"].items.compactMap {
      MailFolderItem(value: $0, accountID: account.accountID, source: account.source)
    }
    folderReads[account] = (Date(), found)
    return found
  }

  private func path(cursor: String?) -> String {
    let base = selectedAccount.map { MailEndpoint.account($0) + "/threads" } ?? "/api/v1/comms/mail/inbox/threads"
    return MailEndpoint.query(base, search.queryItems(
      filter: filter, folder: selectedAccount == nil ? nil : selectedFolder, account: selectedAccount, cursor: cursor))
  }

  private func rows(_ page: ChatValue) -> [MailThreadItem] {
    let inAccount = selectedAccount == nil ? nil : selectedFolder
    var seen = leaving
    return page["items"].items.compactMap {
      MailThreadItem(value: $0, fallbackAccount: currentAccount, fallbackFolder: inAccount)
    }.filter { seen.insert($0.compositeID).inserted }
  }

  /// The first page, with whatever was listed before let go.
  func reload() async {
    pagesLoaded = 0
    await read(starting: true)
  }

  /// The first page again, under the pages already read: a list that is being read does not jump.
  func refresh() async { await read(starting: false) }

  private func read(starting: Bool) async {
    guard api.isActive else { return }
    generation += 1
    let current = generation
    guard readable else {
      threads = []
      loading = false
      failed = false
      return
    }
    if starting || threads.isEmpty { loading = true }
    do {
      let page = try await api.readMail(path(cursor: nil))
      guard current == generation, !Task.isCancelled else { return }
      let head = rows(page)
      let next = page["nextCursor"].text
      if pagesLoaded > 1, !next.isEmpty, let last = head.last.flatMap({ $0.receivedAt }).flatMap(chatDate) {
        let known = Set(head.map(\.compositeID))
        threads = head + threads.filter { row in
          !known.contains(row.compositeID) && (row.receivedAt.flatMap(chatDate) ?? .distantPast) < last
        }
      } else {
        threads = head
        nextCursor = next.isEmpty ? nil : next
        pagesLoaded = 1
      }
      degraded = page["degraded"].items.compactMap(MailDegradedAccount.init)
      loading = false
      failed = false
      moreFailed = false
    } catch {
      guard current == generation, !Task.isCancelled, api.isActive else { return }
      loading = false
      failed = true
      // A sign-in that ended marks the mailbox on the server: reading it again is what lets the page
      // say Reconnect instead of a bare failure.
      await loadAccounts()
    }
  }

  func loadMore() async {
    guard !loadingMore, let cursor = nextCursor, api.isActive else { return }
    let current = generation
    loadingMore = true
    moreFailed = false
    defer { loadingMore = false }
    do {
      let page = try await api.readMail(path(cursor: cursor))
      guard current == generation || nextCursor == cursor, !Task.isCancelled else { return }
      let known = Set(threads.map(\.compositeID))
      threads += rows(page).filter { !known.contains($0.compositeID) }
      let next = page["nextCursor"].text
      nextCursor = next.isEmpty ? nil : next
      pagesLoaded += 1
      let missing = page["degraded"].items.compactMap(MailDegradedAccount.init)
      degraded += missing.filter { account in !degraded.contains { $0.id == account.id } }
    } catch {
      if !Task.isCancelled, api.isActive { moreFailed = true }
    }
  }

  func toggleSelection(_ item: MailThreadItem) {
    UISelectionFeedbackGenerator().selectionChanged()
    if selectedCompositeIDs.remove(item.compositeID) == nil { selectedCompositeIDs.insert(item.compositeID) }
  }

  func selectAll() { selectedCompositeIDs = Set(threads.map(\.compositeID)) }
}

extension MailInboxStore {
  func retryOrganise() async {
    guard let failure = organiseFailure else { return }
    organiseFailure = nil
    await organise(failure.threads, failure.action, destinations: failure.destinations)
  }

  /// Shows the change at once, then keeps only what the server confirmed: the rest comes back, stays
  /// selected and can be tried again.
  func organise(
    _ targets: [MailThreadItem], _ action: MailOrganiseAction,
    destinations: [ChatPath.MailAccountRouteRef: String] = [:]
  ) async {
    let batches = MailBatch.split(
      targets, mailbox: selectedAccount, folder: selectedAccount == nil ? nil : selectedFolder)
    guard !batches.isEmpty, api.isActive else { return }
    let all = batches.flatMap(\.threads)
    organising += 1
    organiseFailure = nil
    show(all, action)
    var refused: [MailThreadItem] = []
    var sentence = mailText("mail.actions.organiseFailed")
    for batch in batches {
      var confirmed: Set<String> = []
      if action != .move || destinations[batch.mailbox] != nil {
        do {
          confirmed = try await api.organiseMail(
            batch.mailbox, folder: batch.folder, threads: batch.threads.map(\.id), action: action,
            destination: destinations[batch.mailbox])
        } catch { sentence = chatFormRefusal(error, fallback: sentence) }
      }
      refused += batch.threads.filter { !confirmed.contains($0.id) }
    }
    leaving.subtract(all.map(\.compositeID))
    organising -= 1
    for batch in batches { folderReads[batch.mailbox] = nil }
    guard api.isActive else { return }
    if refused.isEmpty {
      if isEditing { endEditing() }
    } else {
      restore(refused)
      if isEditing { selectedCompositeIDs = Set(refused.map(\.compositeID)) }
      organiseFailure = MailOrganiseFailure(
        threads: refused, action: action, destinations: destinations, sentence: sentence)
      UINotificationFeedbackGenerator().notificationOccurred(.error)
    }
    NotificationCenter.default.post(name: .nessieMailDidMutate, object: nil, userInfo: ["origin": "inbox"])
    await refreshAll()
  }

  private func show(_ targets: [MailThreadItem], _ action: MailOrganiseAction) {
    let keys = Set(targets.map(\.compositeID))
    if action.removes {
      UIImpactFeedbackGenerator(style: .light).impactOccurred()
      leaving.formUnion(keys)
      threads.removeAll { keys.contains($0.compositeID) }
    } else {
      UISelectionFeedbackGenerator().selectionChanged()
      for index in threads.indices where keys.contains(threads[index].compositeID) {
        action.apply(to: &threads[index])
      }
    }
  }

  private func restore(_ refused: [MailThreadItem]) {
    for row in refused {
      if let index = threads.firstIndex(where: { $0.compositeID == row.compositeID }) {
        threads[index] = row
        continue
      }
      let date = row.receivedAt.flatMap(chatDate) ?? .distantPast
      let place = threads.firstIndex { ($0.receivedAt.flatMap(chatDate) ?? .distantPast) < date }
      threads.insert(row, at: place ?? threads.endIndex)
    }
  }
}

import NessieUI
import SwiftUI

/// The conversations of a mailbox, a folder or All Inboxes, with what could not be read said above them.
struct MailInboxList: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var store: MailInboxStore
  let openedKey: String?
  let selectedThreadKey: String?
  let open: (MailThreadItem) -> Void
  let move: ([MailThreadItem]) -> Void
  let navigate: (String) -> Void

  var body: some View {
    if store.loading && store.threads.isEmpty {
      NessieSkeleton(.list).frame(maxHeight: .infinity, alignment: .top).clipped()
    } else if store.failed && store.threads.isEmpty {
      failure
    } else {
      list
    }
  }

  private var failure: some View {
    NessieEmptyState(mailText("mail.loadMailboxError"), icon: .warning) {
      NessieButton(mailText("mail.tryAgain")) { Task { await store.reload() } }
      if let account = store.currentAccount {
        NessieButton(mailText("mail.checkMailboxSettings"), variant: .plain) { navigate(account.settingsPath) }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private var paging: NessiePagingState {
    if store.nextCursor == nil { return .finished }
    if store.moreFailed { return .failed(mailText("mail.loadMailboxError")) }
    return store.loadingMore ? .loading : .more
  }

  private var list: some View {
    List {
      Group {
        if let failure = store.organiseFailure {
          NessieNotice(
            failure.sentence, tone: .danger, onDismiss: { store.organiseFailure = nil },
            actions: { NessieLink(failure.retryTitle) { Task { await store.retryOrganise() } } })
        }
        if store.failed {
          NessieNotice(mailText("mail.loadMailboxError"), tone: .danger) {
            NessieLink(mailText("mail.tryAgain")) { Task { await store.refresh() } }
          }
        }
        if !store.degraded.isEmpty { degraded }
        if store.threads.isEmpty {
          NessieEmptyState(store.emptyText, icon: .inbox).frame(maxWidth: .infinity)
        }
      }
      .listRowSeparator(.hidden)
      .listRowBackground(palette.surface)
      ForEach(store.threads, id: \.compositeID) { item in row(item) }
      NessieLoadMore(paging) { Task { await store.loadMore() } }
        .listRowBackground(palette.surface)
        .listRowSeparator(.hidden)
      if !store.isEditing {
        VStack(spacing: NessieSpace.s0) {
          Color.clear.frame(height: 68)
          StackBottomClearance()
        }
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
      }
    }
    .listStyle(.plain)
    .scrollContentBackground(.hidden)
    .background(palette.surface)
    .refreshable {
      UIImpactFeedbackGenerator(style: .light).impactOccurred()
      await store.loadAccounts()
      await store.reload()
    }
  }

  private var degraded: some View {
    NessieNotice(
      store.degraded.map(\.sentence).joined(separator: "\n"), title: mailText("inbox.degradedBannerHeading"),
      tone: .warning
    ) {
      ForEach(store.degraded.filter { $0.reason == "needs_reauthorization" }) { missing in
        if let account = store.account(missing.ref) {
          NessieLink(mailText("mail.reconnect") + " · " + account.displayLabel) { navigate(account.settingsPath) }
        }
      }
    }
  }

  private func row(_ item: MailThreadItem) -> some View {
    let picked = store.selectedCompositeIDs.contains(item.compositeID)
    let highlighted = store.isEditing
      ? picked : (selectedThreadKey == item.id || openedKey == item.compositeID)
    return MailThreadRow(
      model: item.rowModel, showsMailbox: store.selectedAccount == nil, picked: store.isEditing ? picked : nil
    ) {
      if store.isEditing { store.toggleSelection(item) } else { open(item) }
    }
    .listRowInsets(EdgeInsets(top: 4, leading: 12, bottom: 4, trailing: 14))
    .listRowBackground(highlighted ? palette.contentSelection : palette.surface)
    .listRowSeparatorTint(palette.divider)
    .nessieSwipeActions(
      leading: store.isEditing ? [] : [swipe(item, item.unread ? .markRead : .markUnread)],
      trailing: store.isEditing ? [] : [
        swipe(item, .trash, tone: .danger), swipe(item, .archive),
        swipe(item, item.flagged ? .unflag : .flag, tone: .warning),
        NessieSwipeAction(L("Move"), icon: .move, tone: .neutral) { move([item]) }
      ]
    )
    .contextMenu {
      if !store.isEditing {
        menu(item, item.unread ? .markRead : .markUnread)
        menu(item, item.flagged ? .unflag : .flag)
        Button { move([item]) } label: { Label(L("Move to…"), systemImage: NessieIconName.move.symbol) }
        menu(item, .archive)
        menu(item, .trash)
      }
    }
  }

  private func swipe(
    _ item: MailThreadItem, _ action: MailOrganiseAction, tone: NessieTone = .accent
  ) -> NessieSwipeAction {
    NessieSwipeAction(action.title, icon: action.icon, tone: tone) { Task { await store.organise([item], action) } }
  }

  private func menu(_ item: MailThreadItem, _ action: MailOrganiseAction) -> some View {
    Button(role: action == .trash ? .destructive : nil) {
      Task { await store.organise([item], action) }
    } label: {
      Label(action.title, systemImage: action.icon.symbol)
    }
  }
}

extension MailOrganiseAction {
  var icon: NessieIconName {
    switch self {
    case .markRead: return .markRead
    case .markUnread: return .mail
    case .flag, .unflag: return .flag
    case .archive: return .archive
    case .trash: return .trash
    case .move: return .move
    }
  }
}

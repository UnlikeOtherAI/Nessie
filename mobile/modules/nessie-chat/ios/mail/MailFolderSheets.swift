import NessieUI
import SwiftUI

extension MailFolderItem {
  var icon: NessieIconName {
    switch role {
    case "inbox": return .inbox
    case "flagged": return .flag
    case "drafts": return .file
    case "sent": return .send
    case "archive": return .archive
    case "junk": return .shieldAlert
    case "trash": return .trash
    default: return .folder
    }
  }
}

extension MailAccountItem {
  /// The address when the label is not already the address, and who may read the mailbox.
  var details: String {
    [address == displayLabel ? "" : address, mailText(isPersonal ? "mail.scopePersonal" : "mail.scopeShared")]
      .filter { !$0.isEmpty }.joined(separator: " · ")
  }
}

/// The folders of one mailbox to choose from. A failed read says so and can be tried again.
struct MailFolderRows: View {
  let mailbox: ChatPath.MailAccountRouteRef
  let current: String?
  let read: (ChatPath.MailAccountRouteRef, Bool) async throws -> [MailFolderItem]
  let choose: (MailFolderItem) -> Void
  @State private var folders: [MailFolderItem]?
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    Group {
      if failed {
        NessieErrorState(mailText("inbox.foldersLoadFailed"), layout: .inline) { attempt += 1 }
      } else if let folders {
        ForEach(folders) { folder in
          NessieListRow(
            folder.localizedTitle, leading: .icon(folder.icon), accessory: accessory(folder),
            isEmphasized: folder.unreadCount > 0
          ) { choose(folder) }
        }
      } else {
        NessieSkeleton(.list, count: 4)
      }
    }
    .task(id: attempt) {
      // Every folder the group grows into starts this again.
      guard folders == nil else { return }
      failed = false
      do {
        let found = try await read(mailbox, attempt > 0)
        folders = found.filter { $0.selectable || $0.role == "inbox" }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }

  private func accessory(_ folder: MailFolderItem) -> NessieRowAccessory {
    if folder.id == current { return .check }
    return folder.unreadCount > 0 ? .badge(folder.unreadCount) : .none
  }
}

/// Every mailbox and its folders. One that cannot be read says why, and its row opens the settings
/// that put it right.
struct MailFolderSwitcher: View {
  @ObservedObject var store: MailInboxStore
  let choose: (ChatPath.MailAccountRouteRef?, String?) -> Void
  let navigate: (String) -> Void
  @State private var inspected: MailAccountItem?

  var body: some View {
    NessieList(style: .grouped) {
      if store.accountsFailed && store.accounts.isEmpty {
        NessieListSection {
          NessieErrorState(mailText("mail.accountsError"), layout: .inline) { Task { await store.loadAccounts() } }
        }
      }
      if store.accounts.filter(\.canRead).count >= 2 {
        NessieListSection {
          NessieListRow(
            mailText("inbox.allInboxes"), leading: .icon(.mailboxes),
            accessory: store.selectedAccount == nil ? .check : badge(store.accounts.reduce(0) { $0 + $1.unreadCount })
          ) { choose(nil, nil) }
        }
      }
      if !store.accounts.isEmpty {
        NessieListSection(mailText("mail.mailboxes")) { ForEach(store.accounts, content: row) }
      }
      if let inspected {
        NessieListSection(inspected.displayLabel) {
          MailFolderRows(
            mailbox: inspected.routeRef,
            current: store.selectedAccount == inspected.routeRef ? store.selectedFolder : nil,
            read: { try await store.folders(for: $0, fresh: $1) },
            choose: { choose(inspected.routeRef, $0.id) }
          )
          .id(inspected.key)
        }
      }
    }
    .onAppear {
      let open = store.currentAccount ?? store.accounts.first(where: \.canRead)
      inspected = open?.canRead == true ? open : nil
    }
  }

  private func badge(_ count: Int) -> NessieRowAccessory { count > 0 ? .badge(count) : .none }

  @ViewBuilder private func row(_ account: MailAccountItem) -> some View {
    if let problem = account.problem {
      NessieListRow(
        account.displayLabel, subtitle: account.details, leading: .mark(mailProviderMark(source: account.source, address: account.address)),
        accessory: .pill(problem.status, tone: .warning)
      ) { navigate(account.settingsPath) }
    } else {
      NessieListRow(
        account.displayLabel, subtitle: account.details, leading: .mark(mailProviderMark(source: account.source, address: account.address)),
        accessory: badge(account.unreadCount), isSelected: inspected?.key == account.key
      ) { inspected = account }
    }
  }
}

/// Where to move conversations. Folders belong to a mailbox, so each mailbox is asked for its own.
struct MailMoveFolders: View {
  struct Source: Identifiable {
    let ref: ChatPath.MailAccountRouteRef
    let label: String
    let folder: String?
    var id: String { ref.source + ":" + ref.accountID }
  }

  let sources: [Source]
  let read: (ChatPath.MailAccountRouteRef, Bool) async throws -> [MailFolderItem]
  let done: ([ChatPath.MailAccountRouteRef: String]) -> Void
  @State private var chosen: [ChatPath.MailAccountRouteRef: String] = [:]

  var body: some View {
    NessieList(style: .grouped) {
      if let source = sources.first(where: { chosen[$0.ref] == nil }) {
        NessieListSection(source.label) {
          MailFolderRows(mailbox: source.ref, current: source.folder, read: read) { folder in
            chosen[source.ref] = folder.id
            if sources.allSatisfy({ chosen[$0.ref] != nil }) { done(chosen) }
          }
          .id(source.id)
        }
      }
    }
  }
}

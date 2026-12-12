import SwiftUI
import UIKit

/// Native Apple-Mail-style inbox & folder thread list.
/// Works identically inside iPhone `PhoneStackHost` pushes, iPad Column 2 (`PadColumns.supplementary`),
/// and standalone multi-column `NavigationSplitView` contexts.
struct NativeMailInboxView: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.horizontalSizeClass) private var sizeClass
  @StateObject private var store: MailInboxStore

  let usesExternalNavigation: Bool
  let routesFolderSelection: Bool
  let selectedThreadKey: String?
  let navigate: (String) -> Void
  let openCompose: (ChatPath.MailComposeRouteTarget) -> Void
  let bar: ChatPageBar?
  private let routeAccount: ChatPath.MailAccountRouteRef?
  private let routeFolder: String?
  private let routeFilter: MailFilterTab

  @State private var showSearchRefinements = false
  @State private var showFolderSheet = false
  @State private var moveTargets: [MailThreadItem]?
  @State private var inlineSelection: MailThreadItem?
  @State private var searchDebounce: Task<Void, Never>?

  init(
    api: ChatAPI,
    account: ChatPath.MailAccountRouteRef?,
    folder: String?,
    filter: MailFilterTab = .all,
    usesExternalNavigation: Bool = true,
    routesFolderSelection: Bool = false,
    selectedThreadKey: String? = nil,
    bar: ChatPageBar? = nil,
    navigate: @escaping (String) -> Void,
    openCompose: @escaping (ChatPath.MailComposeRouteTarget) -> Void
  ) {
    _store = StateObject(wrappedValue: MailInboxStore(api: api, account: account, folder: folder, filter: filter))
    self.routeAccount = account
    self.routeFolder = folder
    self.routeFilter = filter
    self.usesExternalNavigation = usesExternalNavigation
    self.routesFolderSelection = routesFolderSelection
    self.selectedThreadKey = selectedThreadKey
    self.bar = bar
    self.navigate = navigate
    self.openCompose = openCompose
  }

  private var composeTarget: ChatPath.MailComposeRouteTarget {
    let targetAccount = store.selectedAccount ?? store.accounts.first(where: { $0.canSend && !$0.needsReauth })?.routeRef
    return ChatPath.MailComposeRouteTarget(
      account: targetAccount,
      folder: store.selectedAccount != nil ? store.selectedFolder : nil
    )
  }

  private var canComposeAny: Bool {
    store.accounts.contains { $0.canSend && !$0.needsReauth }
  }

  var body: some View {
    Group {
      if !usesExternalNavigation && sizeClass == .regular {
        NavigationSplitView {
          mailboxContent
        } detail: {
          if let selected = inlineSelection, let ref = selected.accountRef?.routeRef ?? store.selectedAccount {
            NativeMailThreadView(
              api: store.api,
              accountRef: ref,
              threadID: selected.id,
              folder: selected.folder ?? (store.selectedAccount != nil ? store.selectedFolder : nil),
              navigate: navigate,
              openCompose: openCompose,
              onArchivedOrTrashed: {
                inlineSelection = nil
                Task { await store.reload(silent: true) }
              }
            )
            .id(selected.compositeID)
          } else {
            ContentUnavailableView(L("Select a conversation"), systemImage: "envelope.open")
              .frame(maxWidth: .infinity, maxHeight: .infinity)
              .background(palette.surface)
          }
        }
      } else {
        mailboxContent
      }
    }
    .sheet(isPresented: $showFolderSheet) {
      MailFolderSwitcherSheet(
        store: store,
        onSelectAll: {
          selectFolder(account: nil, folder: nil)
        },
        onSelectFolder: { accountRef, folderID in
          selectFolder(account: accountRef, folder: folderID)
        }
      )
      .environmentObject(palette)
    }
    .sheet(isPresented: Binding(get: { moveTargets != nil }, set: { if !$0 { moveTargets = nil } })) {
      if let targets = moveTargets {
        MailMoveFolderSheet(
          store: store,
          targets: targets,
          onSelectFolder: { targetFolderID in
            moveTargets = nil
            store.isEditing = false
            Task { await store.organise(threads: targets, action: "move", targetFolder: targetFolderID) }
          }
        )
        .environmentObject(palette)
      }
    }
  }

  private func selectFolder(account: ChatPath.MailAccountRouteRef?, folder: String?) {
    showFolderSheet = false
    if routesFolderSelection {
      navigate(ChatPath.canonicalPath(for: .mailInbox(account: account, folder: folder, filter: nil)))
    } else {
      Task { await store.select(account: account, folder: folder) }
    }
  }

  private var mailboxContent: some View {
    ZStack(alignment: .bottomTrailing) {
      VStack(spacing: 0) {
        if let account = store.currentAccount, account.needsReauth {
          reauthBanner(account)
        }
        filterAndSearchBar
        if showSearchRefinements || store.search.hasRefinements {
          refinementsPanel
        }
        Divider().overlay(palette.divider)
        listBody
        if store.isEditing {
          batchActionBar
        }
      }
      .background(palette.surface)
      .foregroundStyle(palette.text)

      if !store.isEditing && canComposeAny {
        floatingComposeButton
      }
    }
    .navigationTitle(store.title)
    .navigationBarTitleDisplayMode(.inline)
    .searchable(text: $store.search.text, placement: .navigationBarDrawer(displayMode: .automatic), prompt: L("Search mail"))
    .toolbar {
      ToolbarItemGroup(placement: .topBarTrailing) {
        Button {
          showFolderSheet = true
        } label: {
          Image(systemName: "folder")
        }
        .accessibilityLabel(L("Folders"))
        .accessibilityIdentifier("nessie.native.mail.folders")

        if !store.threads.isEmpty {
          Button(store.isEditing ? L("Done") : L("Select")) {
            withAnimation(.easeInOut(duration: 0.18)) {
              store.isEditing.toggle()
              if !store.isEditing { store.selectedCompositeIDs.removeAll() }
            }
          }
        }
      }
    }
    .task { await store.loadInitial() }
    .onChange(of: routeAccount) { _, nextAccount in
      Task { await store.select(account: nextAccount, folder: routeFolder) }
    }
    .onChange(of: routeFolder) { _, nextFolder in
      let resolved = nextFolder?.isEmpty == false ? nextFolder! : "INBOX"
      if store.selectedFolder != resolved {
        Task { await store.selectFolder(resolved) }
      }
    }
    .onChange(of: routeFilter) { _, nextFilter in
      if store.filter != nextFilter { store.filter = nextFilter }
    }
    .onChange(of: store.search.text) { _, _ in
      searchDebounce?.cancel()
      searchDebounce = Task {
        try? await Task.sleep(for: .milliseconds(320))
        guard !Task.isCancelled else { return }
        await store.reload(silent: true)
      }
    }
    .onChange(of: store.filter) { _, _ in
      Task { await store.reload(silent: true) }
    }
  }

  private func reauthBanner(_ account: MailAccountItem) -> some View {
    HStack(spacing: 10) {
      Image(systemName: "exclamationmark.shield.fill")
        .foregroundStyle(palette.warning)
      VStack(alignment: .leading, spacing: 2) {
        Text(L("Needs reauthorization"))
          .font(.caption.weight(.semibold))
        Text(account.address)
          .font(.caption2)
          .foregroundStyle(palette.textMuted)
      }
      Spacer()
      Button(L("Reconnect")) {
        let encodedID = account.id.addingPercentEncoding(
          withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))
        ) ?? account.id
        let settingsPath = account.source == "mailbox"
          ? (account.isPersonal ? "/settings/accounts/mailbox:\(encodedID)" : "/admin/connections/mailbox:\(encodedID)")
          : "/settings/accounts/comms:\(encodedID)"
        navigate(settingsPath)
      }
      .font(.caption.weight(.semibold))
      .buttonStyle(.bordered)
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 8)
    .background(palette.warning.opacity(0.12))
  }

  private var filterAndSearchBar: some View {
    HStack(spacing: 8) {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 6) {
          ForEach(MailFilterTab.allCases) { tab in
            let selected = store.filter == tab
            Button {
              UISelectionFeedbackGenerator().selectionChanged()
              store.filter = tab
            } label: {
              Text(tab.title)
                .font(.subheadline.weight(selected ? .semibold : .medium))
                .foregroundStyle(selected ? palette.contentOnAccent : palette.text)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(selected ? palette.contentAccent : palette.controlSurface, in: Capsule())
            }
            .buttonStyle(.plain)
          }
        }
      }
      Button {
        withAnimation(.easeInOut(duration: 0.18)) { showSearchRefinements.toggle() }
      } label: {
        Image(systemName: showSearchRefinements || store.search.hasRefinements
          ? "line.3.horizontal.decrease.circle.fill"
          : "line.3.horizontal.decrease.circle")
          .font(.title3)
          .foregroundStyle(store.search.hasRefinements ? palette.contentAccent : palette.textMuted)
          .frame(width: 34, height: 34)
      }
      .buttonStyle(.plain)
      .accessibilityLabel(L("Search filters"))
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 8)
    .background(palette.surface)
  }

  private var refinementsPanel: some View {
    VStack(spacing: 8) {
      HStack(spacing: 8) {
        refinementField(L("From"), text: $store.search.from)
        refinementField(L("To"), text: $store.search.to)
      }
      HStack(spacing: 8) {
        refinementField(L("Subject"), text: $store.search.subject)
        refinementField(L("Since (YYYY-MM-DD)"), text: $store.search.since)
      }
      HStack {
        if !store.search.isEmpty {
          Button(L("Clear")) {
            store.search = MailSearchQuery()
            Task { await store.reload() }
          }
          .font(.caption.weight(.semibold))
          .foregroundStyle(palette.danger)
        }
        Spacer()
        Button(L("Apply filters")) {
          Task { await store.reload() }
        }
        .font(.caption.weight(.semibold))
        .buttonStyle(.borderedProminent)
        .tint(palette.contentAccent)
      }
    }
    .padding(.horizontal, 14)
    .padding(.bottom, 10)
    .background(palette.surface)
  }

  private func refinementField(_ placeholder: String, text: Binding<String>) -> some View {
    TextField(placeholder, text: text)
      .font(.caption)
      .textInputAutocapitalization(.never)
      .autocorrectionDisabled()
      .padding(.horizontal, 10)
      .padding(.vertical, 7)
      .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 8))
      .onSubmit { Task { await store.reload() } }
  }

  @ViewBuilder private var listBody: some View {
    if store.loading && store.threads.isEmpty {
      ProgressView()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else if let error = store.error, store.threads.isEmpty {
      ContentUnavailableView {
        Label(L("Could not load mail"), systemImage: "wifi.exclamationmark")
      } description: {
        Text(error)
      } actions: {
        Button(L("Try again")) { Task { await store.reload() } }
          .buttonStyle(.borderedProminent)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else if store.threads.isEmpty {
      ContentUnavailableView(
        L(store.search.isEmpty ? "No emails in this folder" : "No matching emails"),
        systemImage: "tray"
      )
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else {
      List {
        if let error = store.error {
          Text(error)
            .font(.caption)
            .foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        }
        ForEach(store.threads, id: \.compositeID) { item in
          let isSelectedRow = store.isEditing
            ? store.selectedCompositeIDs.contains(item.compositeID)
            : (selectedThreadKey == item.id || inlineSelection?.compositeID == item.compositeID)
          MailThreadRowView(
            item: item,
            model: item.rowModel,
            showAccountBadge: store.selectedAccount == nil,
            isEditing: store.isEditing,
            isSelected: isSelectedRow
          ) {
            if store.isEditing {
              store.toggleSelection(item)
            } else {
              openThread(item)
            }
          }
          .listRowInsets(EdgeInsets(top: 4, leading: 12, bottom: 4, trailing: 14))
          .listRowBackground(isSelectedRow ? palette.contentSelection : palette.surface)
          .listRowSeparatorTint(palette.divider)
          .swipeActions(edge: .leading, allowsFullSwipe: true) {
            Button {
              Task { await store.organise(threads: [item], action: item.unread ? "mark_read" : "mark_unread") }
            } label: {
              Label(L(item.unread ? "Mark read" : "Mark unread"),
                systemImage: item.unread ? "envelope.open" : "envelope.badge")
            }
            .tint(palette.contentAccent)
          }
          .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button(role: .destructive) {
              Task { await store.organise(threads: [item], action: "trash") }
            } label: {
              Label(L("Trash"), systemImage: "trash")
            }
            Button {
              Task { await store.organise(threads: [item], action: "archive") }
            } label: {
              Label(L("Archive"), systemImage: "archivebox")
            }
            .tint(.indigo)
            Button {
              Task { await store.organise(threads: [item], action: item.flagged ? "unflag" : "flag") }
            } label: {
              Label(L(item.flagged ? "Unflag" : "Flag"), systemImage: item.flagged ? "flag.slash" : "flag")
            }
            .tint(.orange)
            Button {
              moveTargets = [item]
            } label: {
              Label(L("Move"), systemImage: "folder")
            }
            .tint(.gray)
          }
          .contextMenu {
            Button {
              Task { await store.organise(threads: [item], action: item.unread ? "mark_read" : "mark_unread") }
            } label: {
              Label(L(item.unread ? "Mark read" : "Mark unread"),
                systemImage: item.unread ? "envelope.open" : "envelope.badge")
            }
            Button {
              Task { await store.organise(threads: [item], action: item.flagged ? "unflag" : "flag") }
            } label: {
              Label(L(item.flagged ? "Unflag" : "Flag"), systemImage: item.flagged ? "flag.slash" : "flag")
            }
            Button {
              moveTargets = [item]
            } label: {
              Label(L("Move to…"), systemImage: "folder")
            }
            Button {
              Task { await store.organise(threads: [item], action: "archive") }
            } label: {
              Label(L("Archive"), systemImage: "archivebox")
            }
            Button(role: .destructive) {
              Task { await store.organise(threads: [item], action: "trash") }
            } label: {
              Label(L("Trash"), systemImage: "trash")
            }
          }
        }
        if store.nextCursor != nil {
          Button {
            Task { await store.loadMore() }
          } label: {
            HStack {
              Spacer()
              if store.loadingMore { ProgressView() } else { Text(L("Load more")) }
              Spacer()
            }
          }
          .disabled(store.loadingMore)
          .listRowBackground(palette.surface)
        }
        if !store.isEditing {
          VStack(spacing: 0) {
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
  }

  private var batchActionBar: some View {
    let targets = store.selectedThreads
    let count = targets.count
    let allRead = !targets.isEmpty && targets.allSatisfy { !$0.unread }
    let allFlagged = !targets.isEmpty && targets.allSatisfy { $0.flagged }
    return VStack(spacing: 0) {
      Divider().overlay(palette.divider)
      VStack(spacing: 8) {
        HStack {
          Text(String(format: L("%lld selected"), Int64(count)))
            .font(.caption.weight(.semibold))
            .foregroundStyle(palette.textMuted)
          Spacer()
          Button(L("Select all")) {
            store.selectedCompositeIDs = Set(store.threads.map(\.compositeID))
          }
          .font(.caption.weight(.semibold))
          .foregroundStyle(palette.link)
        }
        HStack(spacing: 12) {
          batchButton(allRead ? L("Mark unread") : L("Mark read"), systemImage: allRead ? "envelope.badge" : "envelope.open") {
            Task { await store.organise(threads: targets, action: allRead ? "mark_unread" : "mark_read") }
          }
          batchButton(allFlagged ? L("Unflag") : L("Flag"), systemImage: allFlagged ? "flag.slash" : "flag") {
            Task { await store.organise(threads: targets, action: allFlagged ? "unflag" : "flag") }
          }
          batchButton(L("Move"), systemImage: "folder") {
            moveTargets = targets
          }
          batchButton(L("Archive"), systemImage: "archivebox") {
            Task { await store.organise(threads: targets, action: "archive") }
          }
          batchButton(L("Trash"), systemImage: "trash", role: .destructive) {
            Task { await store.organise(threads: targets, action: "trash") }
          }
        }
        .disabled(targets.isEmpty)
        StackBottomClearance()
      }
      .padding(.horizontal, 14)
      .padding(.top, 10)
      .padding(.bottom, 8)
      .background(palette.controlSurface)
    }
  }

  private func batchButton(_ title: String, systemImage: String, role: ButtonRole? = nil, action: @escaping () -> Void) -> some View {
    Button(role: role, action: action) {
      VStack(spacing: 3) {
        Image(systemName: systemImage).font(.body)
        Text(title).font(.caption2).lineLimit(1)
      }
      .frame(maxWidth: .infinity, minHeight: 42)
    }
    .buttonStyle(.plain)
    .foregroundStyle(role == .destructive ? palette.danger : palette.text)
  }

  private var floatingComposeButton: some View {
    VStack(spacing: 0) {
      Button {
        openCompose(composeTarget)
      } label: {
        Label(L("New email"), systemImage: "square.and.pencil")
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(palette.contentOnAccent)
          .padding(.horizontal, 16)
          .padding(.vertical, 12)
          .background(palette.contentAccent, in: Capsule())
          .shadow(color: .black.opacity(0.18), radius: 8, y: 3)
      }
      .buttonStyle(.plain)
      .padding(.trailing, 16)
      .padding(.bottom, 14)
      StackBottomClearance()
    }
  }

  private func openThread(_ item: MailThreadItem) {
    if !usesExternalNavigation && sizeClass == .regular {
      inlineSelection = item
      return
    }
    guard let ref = item.accountRef?.routeRef ?? store.selectedAccount else { return }
    let targetFolder = item.folder ?? (store.selectedAccount != nil ? store.selectedFolder : nil)
    let path = ChatPath.canonicalPath(for: .mailThread(account: ref, threadID: item.id, folder: targetFolder))
    navigate(path)
  }
}

private struct MailThreadRowView: View {
  @EnvironmentObject private var palette: ChatPalette
  let item: MailThreadItem
  let model: MailThreadRowModel
  let showAccountBadge: Bool
  let isEditing: Bool
  let isSelected: Bool
  let tap: () -> Void

  var body: some View {
    Button(action: tap) {
      HStack(alignment: .top, spacing: 8) {
        if isEditing {
          Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
            .font(.title3)
            .foregroundStyle(isSelected ? palette.contentAccent : palette.textMuted)
            .padding(.top, 8)
        }
        statusGutter
        ChatAvatar(
          name: model.senderName,
          photo: "",
          size: 28,
          background: palette.controlSurface,
          foreground: palette.text,
          round: true
        )
        .padding(.top, 2)
        VStack(alignment: .leading, spacing: 2) {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(model.senderName)
              .font(.subheadline.weight(model.unread ? .bold : .medium))
              .foregroundStyle(palette.text)
              .lineLimit(1)
            if model.messageCount > 1 {
              Text("(\(model.messageCount))")
                .font(.caption2.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(palette.textMuted)
            }
            Spacer(minLength: 6)
            Text(MailDateFormatting.tabular(model.receivedAt))
              .font(.caption)
              .monospacedDigit()
              .foregroundStyle(palette.textMuted)
          }
          HStack(spacing: 6) {
            Text(model.subject.isEmpty ? L("(No subject)") : model.subject)
              .font(.footnote.weight(model.unread ? .semibold : .regular))
              .foregroundStyle(palette.text)
              .lineLimit(1)
            Spacer(minLength: 4)
            if model.hasAttachments {
              Image(systemName: "paperclip")
                .font(.caption2)
                .foregroundStyle(palette.textMuted)
            }
            if showAccountBadge, let label = model.accountLabel, !label.isEmpty {
              HStack(spacing: 2) {
                if model.accountScope == "personal" {
                  Image(systemName: "lock").font(.system(size: 9))
                }
                Text(label).lineLimit(1)
              }
              .font(.caption2)
              .foregroundStyle(palette.textMuted)
              .padding(.horizontal, 6)
              .padding(.vertical, 1)
              .background(palette.controlSurface, in: Capsule())
              .frame(maxWidth: 110, alignment: .trailing)
            }
          }
          if !model.snippet.isEmpty {
            Text(model.snippet)
              .font(.caption)
              .foregroundStyle(palette.textMuted)
              .lineLimit(2)
              .frame(maxWidth: .infinity, alignment: .leading)
          }
        }
      }
      .padding(.vertical, 4)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("nessie.native.mail.thread-row")
  }

  private var statusGutter: some View {
    VStack(spacing: 4) {
      Circle()
        .fill(model.unread ? palette.contentAccent : Color.clear)
        .frame(width: 8, height: 8)
      if model.flagged {
        Image(systemName: "flag.fill")
          .font(.system(size: 9))
          .foregroundStyle(palette.warning)
      } else if model.replied {
        Image(systemName: "arrowshape.turn.up.left.fill")
          .font(.system(size: 9))
          .foregroundStyle(palette.textMuted)
      } else if model.forwarded {
        Image(systemName: "arrowshape.turn.up.right.fill")
          .font(.system(size: 9))
          .foregroundStyle(palette.textMuted)
      }
    }
    .frame(width: 14)
    .padding(.top, 5)
  }
}

struct MailFolderSwitcherSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  @ObservedObject var store: MailInboxStore
  let onSelectAll: () -> Void
  let onSelectFolder: (ChatPath.MailAccountRouteRef, String) -> Void

  @State private var inspectedAccount: MailAccountItem?
  @State private var inspectedFolders: [MailFolderItem] = []
  @State private var loadingFolders = false

  var body: some View {
    NavigationStack {
      List {
        if store.accounts.filter({ $0.canRead }).count >= 2 {
          Section {
            Button(action: onSelectAll) {
              HStack {
                Label(L("All Inboxes"), systemImage: "tray.2")
                Spacer()
                if store.selectedAccount == nil {
                  Image(systemName: "checkmark").foregroundStyle(palette.contentAccent)
                }
              }
            }
            .listRowBackground(palette.surface)
          }
        }
        Section(L("Mailboxes")) {
          ForEach(store.accounts) { account in
            Button {
              inspectedAccount = account
              Task { await loadFolders(for: account) }
            } label: {
              HStack {
                VStack(alignment: .leading, spacing: 2) {
                  HStack(spacing: 4) {
                    Text(account.displayLabel).font(.body)
                    if account.isPersonal {
                      Image(systemName: "lock").font(.caption2).foregroundStyle(palette.textMuted)
                    }
                  }
                  Text(account.address).font(.caption).foregroundStyle(palette.textMuted)
                }
                Spacer()
                if account.unreadCount > 0 {
                  Text(String(account.unreadCount))
                    .font(.caption.bold())
                    .monospacedDigit()
                    .foregroundStyle(palette.textMuted)
                }
                if inspectedAccount?.id == account.id && inspectedAccount?.source == account.source {
                  Image(systemName: "chevron.down").font(.caption).foregroundStyle(palette.textMuted)
                }
              }
            }
            .listRowBackground(palette.surface)
          }
        }
        if let inspectedAccount {
          Section(inspectedAccount.displayLabel) {
            if loadingFolders {
              ProgressView().listRowBackground(palette.surface)
            } else {
              ForEach(inspectedFolders.filter { $0.selectable || $0.role == "inbox" }) { folder in
                Button {
                  onSelectFolder(inspectedAccount.routeRef, folder.id)
                } label: {
                  HStack {
                    Label(folder.localizedTitle, systemImage: folder.sfSymbol)
                    Spacer()
                    if folder.unreadCount > 0 {
                      Text(String(folder.unreadCount))
                        .font(.caption.bold())
                        .monospacedDigit()
                        .foregroundStyle(palette.textMuted)
                    }
                    if store.selectedAccount == inspectedAccount.routeRef && store.selectedFolder == folder.id {
                      Image(systemName: "checkmark").foregroundStyle(palette.contentAccent)
                    }
                  }
                }
                .listRowBackground(palette.surface)
              }
            }
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(palette.groupedSurface)
      .foregroundStyle(palette.text)
      .navigationTitle(L("Folders"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Cancel")) { dismiss() }
        }
      }
      .task {
        if let active = store.currentAccount ?? store.accounts.first {
          inspectedAccount = active
          await loadFolders(for: active)
        }
      }
    }
    .tint(palette.link)
    .presentationBackground { palette.groupedSurface }
  }

  private func loadFolders(for account: MailAccountItem) async {
    loadingFolders = true
    defer { loadingFolders = false }
    inspectedFolders = await store.folders(for: account.routeRef)
  }
}

struct MailMoveFolderSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  @ObservedObject var store: MailInboxStore
  let targets: [MailThreadItem]
  let onSelectFolder: (String) -> Void

  @State private var folders: [MailFolderItem] = []
  @State private var loading = true

  private var targetAccountRef: ChatPath.MailAccountRouteRef? {
    targets.first?.accountRef?.routeRef ?? store.selectedAccount
  }

  var body: some View {
    NavigationStack {
      List {
        if loading {
          ProgressView().listRowBackground(palette.surface)
        } else {
          ForEach(folders.filter(\.selectable)) { folder in
            Button {
              onSelectFolder(folder.id)
            } label: {
              HStack {
                Label(folder.localizedTitle, systemImage: folder.sfSymbol)
                Spacer()
                if folder.id == store.selectedFolder {
                  Image(systemName: "checkmark").foregroundStyle(palette.textMuted)
                }
              }
            }
            .listRowBackground(palette.surface)
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(palette.groupedSurface)
      .foregroundStyle(palette.text)
      .navigationTitle(L("Move to…"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Cancel")) { dismiss() }
        }
      }
      .task {
        defer { loading = false }
        if let ref = targetAccountRef {
          folders = await store.folders(for: ref)
        }
      }
    }
    .tint(palette.link)
    .presentationBackground { palette.groupedSurface }
  }
}

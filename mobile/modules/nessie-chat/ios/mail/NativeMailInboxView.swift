import NessieUI
import SwiftUI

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

  @State private var showFolders = false
  @State private var moving: [MailThreadItem] = []
  @State private var connecting = false
  @State private var asking = false
  @State private var opened: MailThreadItem?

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

  private var opensBeside: Bool { !usesExternalNavigation && sizeClass == .regular }

  var body: some View {
    Group {
      if opensBeside {
        NavigationSplitView { mailbox } detail: { reader }
      } else {
        mailbox
      }
    }
    .nessieSheet(L("Folders"), isPresented: $showFolders, scrolls: false) {
      MailFolderSwitcher(store: store, choose: show) { path in
        showFolders = false
        navigate(path)
      }
    }
    .nessieSheet(L("Move to…"), isPresented: Binding(
      get: { !moving.isEmpty }, set: { if !$0 { moving = [] } }
    ), scrolls: false) {
      MailMoveFolders(
        sources: sources(of: moving), read: { try await store.folders(for: $0, fresh: $1) },
        done: { places in
          let targets = moving
          moving = []
          Task { await store.organise(targets, .move, destinations: places) }
        })
    }
    .mailConnect(api: store.api, isPresented: $connecting, navigate: navigate, connected: refresh)
    .sheet(isPresented: $asking) {
      MailAskAgentSheet(api: store.api, context: question, open: navigate).environmentObject(palette)
    }
    .nessieAppearance(palette)
  }

  /// What an agent is told the person is looking at.
  private var question: MailQuestionContext {
    guard let ref = store.selectedAccount else { return .allInboxes }
    return MailQuestionContext(
      mailbox: store.currentAccount?.displayLabel ?? ref.accountID, source: ref.source, folder: store.selectedFolder)
  }

  @ViewBuilder private var reader: some View {
    if let opened, let ref = opened.accountRef?.routeRef ?? store.selectedAccount {
      NativeMailThreadView(
        api: store.api, accountRef: ref, threadID: opened.id, folder: store.folder(of: opened),
        navigate: navigate, openCompose: openCompose,
        onArchivedOrTrashed: {
          self.opened = nil
          Task { await store.refresh() }
        }
      )
      .id(opened.compositeID)
    } else {
      NessieEmptyState(mailText("mail.selectConversation"), icon: .mail)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(palette.surface)
    }
  }

  private func sources(of targets: [MailThreadItem]) -> [MailMoveFolders.Source] {
    var seen = Set<ChatPath.MailAccountRouteRef>()
    return targets.compactMap { row in
      guard let ref = row.accountRef?.routeRef ?? store.selectedAccount, seen.insert(ref).inserted else { return nil }
      return MailMoveFolders.Source(
        ref: ref, label: store.account(ref)?.fullLabel ?? row.accountRef?.label ?? "", folder: store.folder(of: row))
    }
  }

  private func show(account: ChatPath.MailAccountRouteRef?, folder: String?) {
    showFolders = false
    if routesFolderSelection {
      navigate(ChatPath.canonicalPath(for: .mailInbox(account: account, folder: folder, filter: nil)))
    } else {
      opened = nil
      Task { await store.select(account: account, folder: folder) }
    }
  }

  /// Written from the open mailbox. All Inboxes leaves the sender to the composer, which offers them all.
  private var composeTarget: ChatPath.MailComposeRouteTarget? {
    guard let account = store.selectedAccount else {
      return store.accounts.contains(where: \.canCompose) ? ChatPath.MailComposeRouteTarget() : nil
    }
    guard store.currentAccount?.canCompose == true, store.currentAccount?.problem == nil else { return nil }
    return ChatPath.MailComposeRouteTarget(account: account, folder: store.selectedFolder)
  }

  private var mailbox: some View {
    ZStack(alignment: .bottomTrailing) {
      Group {
        if let obstacle { obstacle.frame(maxWidth: .infinity, maxHeight: .infinity) } else { conversations }
      }
      .background(palette.surface)
      if !store.isEditing, obstacle == nil, let composeTarget {
        VStack(spacing: NessieSpace.s0) {
          NessieFAB(.pencilLine, label: mailText("mail.newEmail"), title: mailText("mail.newEmail")) {
            openCompose(composeTarget)
          }
          .padding(.trailing, NessieSpace.s16)
          .padding(.bottom, NessieSpace.s12)
          StackBottomClearance()
        }
      }
    }
    .navigationTitle(store.title)
    .navigationBarTitleDisplayMode(.inline)
    .searchable(
      text: $store.typed.text, placement: .navigationBarDrawer(displayMode: .automatic), prompt: L("Search mail"))
    .toolbar { ToolbarItemGroup(placement: .topBarTrailing) { tools } }
    .task { await store.appear() }
    .followsPersonEvents(store.api, refresh: store.catchUp, concerns: store.concerns)
    .onChange(of: routeAccount) { _, next in Task { await store.select(account: next, folder: routeFolder) } }
    .onChange(of: routeFolder) { _, next in
      let folder = MailInboxStore.folder(next)
      if store.selectedFolder != folder { Task { await store.selectFolder(folder) } }
    }
    .onChange(of: routeFilter) { _, next in if store.filter != next { store.filter = next } }
    .onSubmit(of: .search) { Task { await store.applySearch() } }
    .onChange(of: store.typed.text) { _, text in
      if text.isEmpty, !store.search.text.isEmpty { Task { await store.applySearch() } }
    }
    .onChange(of: store.filter) { _, _ in
      store.endEditing()
      Task { await store.reload() }
    }
  }

  @ViewBuilder private var tools: some View {
    Button { showFolders = true } label: { Image(systemName: NessieIconName.folder.symbol) }
      .accessibilityLabel(L("Folders"))
      .accessibilityIdentifier("nessie.native.mail.folders")
    if obstacle == nil, !store.threads.isEmpty {
      Button(store.isEditing ? L("Done") : L("Select")) {
        withAnimation(.easeInOut(duration: 0.18)) {
          if store.isEditing { store.endEditing() } else { store.isEditing = true }
        }
      }
    }
    Menu {
      if obstacle == nil {
        Button { asking = true } label: {
          Label(mailText("help.askAgent"), systemImage: NessieIconName.sparkles.symbol)
        }
      }
      Button { refresh() } label: {
        Label(mailText("mail.refresh"), systemImage: NessieIconName.refresh.symbol)
      }
      if let account = store.currentAccount {
        Button { navigate(account.settingsPath) } label: {
          Label(mailText("mail.openSettings"), systemImage: NessieIconName.settings.symbol)
        }
      }
      Button { navigate(ChatPath.canonicalPath(for: .mailAccounts)) } label: {
        Label(mailText("mail.mail"), systemImage: NessieIconName.mailboxes.symbol)
      }
      Button { navigate(NativeMailAccountsView.programs) } label: {
        Label(mailText("mail.aiApps"), systemImage: NessieIconName.apps.symbol)
      }
    } label: {
      Image(systemName: NessieIconName.more.symbol)
    }
    .accessibilityLabel(L("More actions"))
  }

  private func refresh() {
    Task {
      await store.loadAccounts()
      await store.reload()
    }
  }

  private var conversations: some View {
    VStack(spacing: NessieSpace.s0) {
      MailFilterBar(store: store)
      NessieDivider()
      MailInboxList(
        store: store, openedKey: opened?.compositeID, selectedThreadKey: selectedThreadKey, open: open,
        move: { moving = $0 }, navigate: navigate)
      if store.isEditing { MailSelectionBar(store: store) { moving = $0 } }
    }
  }

  /// What stands where the mail would be while it cannot be read, with the way to put it right.
  private var obstacle: AnyView? {
    if let account = store.currentAccount, let problem = account.problem {
      return AnyView(NessieEmptyState(problem.sentence, icon: .warning) {
        NessieButton(problem.action, variant: .primary) { navigate(account.settingsPath) }
      })
    }
    guard store.accountsLoaded else {
      guard store.accountsFailed, store.threads.isEmpty, !store.loading else { return nil }
      return AnyView(NessieErrorState(mailText("mail.accountsError")) { Task { await store.loadInitial() } })
    }
    if store.accounts.isEmpty {
      return AnyView(NessieEmptyState(
        mailText("mail.emptyTitle"), message: mailText("mail.noAccounts"), icon: .mailboxes
      ) {
        NessieButton(mailText("mail.connectOwn"), variant: .primary) { connecting = true }
      })
    }
    let missing = store.selectedAccount == nil
      ? !store.accounts.contains(where: \.canRead) : store.currentAccount == nil
    guard missing else { return nil }
    return AnyView(NessieEmptyState(mailText("mail.accountMissing"), icon: .mailboxes) {
      NessieButton(mailText("mail.chooseAccount")) { showFolders = true }
    })
  }

  private func open(_ item: MailThreadItem) {
    if opensBeside {
      opened = item
      return
    }
    guard let ref = item.accountRef?.routeRef ?? store.selectedAccount else { return }
    navigate(ChatPath.canonicalPath(for: .mailThread(
      account: ref, threadID: item.id, folder: store.folder(of: item))))
  }
}

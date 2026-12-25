import NessieUI
import SwiftUI

/// Every mailbox the person may read, each opening onto its mail, and the way to connect another. A mailbox
/// that cannot be read says why, and its row opens the settings that put it right.
struct NativeMailAccountsView: View {
  @EnvironmentObject private var palette: ChatPalette
  @StateObject private var store: MailInboxStore
  let navigate: (String) -> Void
  @State private var connecting = false
  static let programs = "/settings/security?tab=programs"
  private static let guide = URL(string: "https://nessie.works/docs/connect")

  init(api: ChatAPI, navigate: @escaping (String) -> Void) {
    _store = StateObject(wrappedValue: MailInboxStore(api: api))
    self.navigate = navigate
  }

  var body: some View {
    Group {
      if !store.accounts.isEmpty {
        mailboxes
      } else if store.accountsLoaded {
        NessieEmptyState(mailText("mail.emptyTitle"), message: mailText("mail.noAccounts"), icon: .mailboxes) {
          NessieButton(mailText("mail.connectOwn"), variant: .primary) { connecting = true }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
      } else if store.accountsFailed {
        NessieErrorState(mailText("mail.accountsError")) { reload() }
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        NessieSkeleton(.list, count: 4).frame(maxHeight: .infinity, alignment: .top)
      }
    }
    .background(palette.surface)
    .navigationTitle(mailText("mail.mail"))
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      NessieBarItems {
        if !store.accounts.isEmpty {
          NessieIconButton(.plus, label: mailText("mail.connectOwn")) { connecting = true }
        }
      }
    }
    .task { await store.loadAccounts() }
    .followsPersonEvents(store.api, refresh: store.loadAccounts, concerns: store.concerns)
    .mailConnect(api: store.api, isPresented: $connecting, navigate: navigate, connected: reload)
    .nessieAppearance(palette)
  }

  private var mailboxes: some View {
    NessieList(style: .grouped) {
      if store.accountsFailed {
        NessieListSection { NessieErrorState(mailText("mail.accountsError"), layout: .inline) { reload() } }
      }
      if store.accounts.filter(\.canRead).count >= 2 {
        NessieListSection {
          NessieListRow(
            mailText("inbox.allInboxes"), leading: .icon(.mailboxes),
            accessory: badge(store.accounts.reduce(0) { $0 + $1.unreadCount })
          ) { navigate(ChatPath.canonicalPath(for: .mailInbox(account: nil, folder: nil, filter: nil))) }
        }
      }
      NessieListSection(mailText("mail.mailboxes")) { ForEach(store.accounts, content: row) }
      NessieListSection(mailText("mail.aiAppsTitle"), footer: mailText("mail.aiAppsHint")) {
        NessieListRow(mailText("mail.aiApps"), leading: .icon(.apps), accessory: .chevron) { navigate(Self.programs) }
        if let guide = Self.guide {
          Link(destination: guide) { Text(mailText("mail.guide")).nessieText(.label, .link) }
            .frame(minHeight: NessieSize.touchTarget)
            .nessiePageMargin()
        }
      }
    }
    .refreshable { await store.loadAccounts() }
  }

  private func badge(_ count: Int) -> NessieRowAccessory { count > 0 ? .badge(count) : .chevron }

  @ViewBuilder private func row(_ account: MailAccountItem) -> some View {
    if let problem = account.problem {
      NessieListRow(
        account.displayLabel, subtitle: account.details, leading: .mark(mailProviderMark(source: account.source, address: account.address)),
        accessory: .pill(problem.status, tone: .warning)
      ) { navigate(account.settingsPath) }
      .accessibilityHint(problem.action)
    } else {
      NessieListRow(
        account.displayLabel, subtitle: account.details, leading: .mark(mailProviderMark(source: account.source, address: account.address)),
        accessory: badge(account.unreadCount), isEmphasized: account.unreadCount > 0
      ) { navigate(ChatPath.canonicalPath(for: .mailInbox(account: account.routeRef, folder: nil, filter: nil))) }
    }
  }

  private func reload() { Task { await store.loadAccounts() } }
}

/// Asks where the email is. Gmail and Microsoft sign in here; any other address is set up in Connected accounts.
private struct MailConnect: ViewModifier {
  private struct Provider: Identifiable { let id: String }

  let api: ChatAPI
  @Binding var isPresented: Bool
  let navigate: (String) -> Void
  let connected: () -> Void
  /// Opened once the question has closed: two sheets cannot stand at the same time.
  @State private var chosen: Provider?
  @State private var provider: Provider?
  @State private var settings = false

  func body(content: Content) -> some View {
    content
      .sheet(isPresented: $isPresented, onDismiss: {
        provider = chosen
        chosen = nil
        if settings { navigate("/settings/accounts?tab=mail") }
        settings = false
      }, content: { question })
      .sheet(item: $provider) { provider in
        NavigationStack {
          ClientsCapabilityPicker(api: api, provider: provider.id) { _ in
            self.provider = nil
            connected()
          }
        }
      }
  }

  private var question: some View {
    NessieSheetScaffold(
      mailText("mail.connectOwn"), subtitle: mailText("connect.question"), onClose: { isPresented = false },
      content: {
        choice(mailText("mail.provider.gmail"), mailText("connect.gmailHint"), .gmail) { chosen = Provider(id: "google") }
        choice(connectionsText("microsoftPage.connect"), nil, .outlook) { chosen = Provider(id: "microsoft") }
        choice(mailText("mail.provider.icloud"), mailText("setup.icloudNotice"), .icloud, other)
        choice(mailText("connect.other"), mailText("connect.otherHint"), .envelope, other)
      })
      .presentationDetents([.medium, .large])
      .presentationDragIndicator(.visible)
  }

  private func choice(
    _ title: String, _ hint: String?, _ mark: NessieMarkName, _ choose: @escaping () -> Void
  ) -> some View {
    NessieListRow(title, subtitle: hint, leading: .mark(mark), accessory: .chevron, subtitleLines: 3) {
      choose()
      isPresented = false
    }
  }

  private func other() { settings = true }
}

extension View {
  /// The question where a person's email is, and the sign-in it leads to.
  func mailConnect(
    api: ChatAPI, isPresented: Binding<Bool>, navigate: @escaping (String) -> Void, connected: @escaping () -> Void
  ) -> some View {
    modifier(MailConnect(api: api, isPresented: isPresented, navigate: navigate, connected: connected))
  }
}

import NessieUI
import SwiftUI

/// One conversation of a mailbox, newest message first, with everything a person can do with it.
struct NativeMailThreadView: View {
  private enum Sheet: Identifiable {
    case ticket
    case finance(MailMessageItem, file: Int)
    case share
    case document(MailMessageItem, MailAttachmentItem)
    case question

    var id: String {
      switch self {
      case .ticket: return "ticket"
      case .finance(let message, let file): return "finance:\(message.id):\(file)"
      case .share: return "share"
      case .document(let message, let file): return "document:\(message.id):\(file.index)"
      case .question: return "question"
      }
    }
  }

  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  @StateObject private var store: MailThreadStore
  @StateObject private var files: MailFileReader
  let navigate: (String) -> Void
  let openCompose: (ChatPath.MailComposeRouteTarget) -> Void
  let bar: ChatPageBar?
  var onArchivedOrTrashed: (() -> Void)?
  @State private var sheet: Sheet?
  @State private var moving = false
  @State private var toast: NessieToast?

  init(
    api: ChatAPI, accountRef: ChatPath.MailAccountRouteRef, threadID: String, folder: String?,
    bar: ChatPageBar? = nil, navigate: @escaping (String) -> Void,
    openCompose: @escaping (ChatPath.MailComposeRouteTarget) -> Void, onArchivedOrTrashed: (() -> Void)? = nil
  ) {
    _store = StateObject(
      wrappedValue: MailThreadStore(api: api, accountRef: accountRef, threadID: threadID, folder: folder))
    _files = StateObject(
      wrappedValue: MailFileReader(
        source: MailBridgeSource(api: api, mailbox: accountRef, thread: threadID, folder: folder)))
    self.bar = bar
    self.navigate = navigate
    self.openCompose = openCompose
    self.onArchivedOrTrashed = onArchivedOrTrashed
  }

  private var title: String { store.subject.isEmpty ? mailText("mail.noSubject") : store.subject }

  var body: some View {
    VStack(spacing: NessieSpace.s0) {
      if store.conversation != nil {
        reading.nessieToast($toast)
        actionBar
      } else if store.failed {
        obstacle.frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        NessieSkeleton(.detail).frame(maxHeight: .infinity, alignment: .top)
      }
    }
    .background(palette.surface)
    .navigationTitle(store.conversation == nil ? L("Mail") : title)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      NessieBarItems {
        if let latest = store.latest {
          NessieIconButton(.reply, label: mailText("compose.reply")) { answer(latest, "reply") }
            .accessibilityIdentifier("nessie.native.mail.reply")
          NessieMoreButton(sections: more)
        }
      }
    }
    .task { await store.load() }
    .followsPersonEvents(store.api, refresh: store.catchUp, concerns: store.concerns)
    .filePreview($files.preview, api: store.api)
    .onChange(of: files.preview) { _, shown in if shown == nil { files.clean() } }
    .sheet(item: $files.shared, onDismiss: { files.clean() }, content: { DocsShareSheet(url: $0.url) })
    .sheet(item: $sheet, content: presented)
    .nessieSheet(L("Move to…"), isPresented: $moving, scrolls: false) {
      MailMoveFolders(
        sources: [MailMoveFolders.Source(
          ref: store.accountRef, label: store.account?.fullLabel ?? "", folder: store.folder)],
        read: { mailbox, _ in try await store.folders(mailbox) },
        done: { places in
          moving = false
          organise(.move, destination: places[store.accountRef])
        })
    }
    .nessieAppearance(palette)
  }

  // MARK: Reading

  private var reading: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: NessieSpace.s0) {
        VStack(alignment: .leading, spacing: NessieSpace.s8) {
          Text(title).nessieText(.heading, .ink).textSelection(.enabled).accessibilityAddTraits(.isHeader)
          if let account = store.account {
            Text(account.fullLabel).nessieText(.caption, .inkMuted)
          }
          if let error = store.readError { NessieNotice(error, tone: .warning) }
          if let error = store.organiseError { NessieNotice(error, tone: .danger) }
          if store.failed { NessieErrorState(mailText("mail.loadConversationError"), layout: .inline, retry: reload) }
          if store.conversation?.earlierMessagesMayExist == true {
            Text(mailText("compose.earlier")).nessieText(.caption, .inkMuted)
          }
        }
        .padding(.vertical, NessieSpace.s12)
        .nessiePageMargin()
        ForEach(store.messages) { message in
          NessieDivider()
          MailMessageCard(
            message: message, source: store.source, isOwn: store.isOwn(message),
            isExternal: MailAddressParser.isExternal(message, mailbox: store.account?.address),
            answersMore: store.answersMore(message), files: files, actions: messageActions)
        }
      }
    }
    .refreshable { await store.load() }
  }

  private var messageActions: MailMessageActions {
    MailMessageActions(
      reply: answer, write: write, resend: resend, save: { sheet = .document($0, $1) },
      sendToFinance: { sheet = .finance($0, file: $1.index) })
  }

  /// A mailbox that has to be put right says so. Anything else can only be tried again.
  @ViewBuilder private var obstacle: some View {
    if let account = store.account, let problem = account.problem {
      NessieEmptyState(problem.sentence, icon: .warning) {
        NessieButton(problem.action, variant: .primary) { navigate(account.settingsPath) }
      }
    } else {
      NessieErrorState(mailText("mail.loadConversationError"), retry: reload)
    }
  }

  private func reload() { Task { await store.load() } }

  // MARK: Actions

  private var actionBar: some View {
    VStack(spacing: NessieSpace.s0) {
      NessieDivider()
      HStack(spacing: NessieSpace.s0) {
        if let latest = store.latest {
          MailBarButton(icon: .reply, title: mailText("compose.reply")) { answer(latest, "reply") }
          if store.answersMore(latest) {
            MailBarButton(icon: .reply, title: mailText("compose.replyAll")) { answer(latest, "replyAll") }
          }
          MailBarButton(icon: .forwardMail, title: mailText("compose.forward")) { answer(latest, "forward") }
        }
        Group {
          MailBarButton(icon: .archive, title: mailText("mail.actions.archive")) { organise(.archive) }
          MailBarButton(icon: .trash, title: L("Trash"), destructive: true) { organise(.trash) }
            .accessibilityLabel(mailText("mail.actions.trash"))
        }
        .disabled(store.organising)
      }
      .padding(.vertical, NessieSpace.s4)
      StackBottomClearance()
    }
  }

  private var more: [[NessieMenuItem]] {
    var made = [NessieMenuItem(mailText("bridges.createTicket"), icon: .checklist) { sheet = .ticket }]
    if let receipt = store.receipt {
      made.append(NessieMenuItem(mailText("bridges.sendToFinance"), icon: .credits) {
        sheet = .finance(receipt.message, file: receipt.file)
      })
    }
    made.append(NessieMenuItem(mailText("bridges.shareInChannel"), icon: .share) { sheet = .share })
    let flag: MailOrganiseAction = store.flagged ? .unflag : .flag
    let read: MailOrganiseAction = store.unread ? .markRead : .markUnread
    return [
      [NessieMenuItem(mailText("help.askAgent"), icon: .sparkles) { sheet = .question }],
      [
        NessieMenuItem(
          mailText(store.flagged ? "mail.actions.unflag" : "mail.actions.flag"), icon: flag.icon,
          disabled: store.organising) { organise(flag) },
        NessieMenuItem(
          mailText(store.unread ? "mail.actions.markRead" : "mail.actions.markUnread"), icon: read.icon,
          disabled: store.organising) { organise(read) },
        NessieMenuItem(L("Move to…"), icon: .folder, disabled: store.organising) { moving = true }
      ],
      made
    ]
  }

  private func organise(_ action: MailOrganiseAction, destination: String? = nil) {
    Task {
      guard await store.organise(action, destination: destination), action.removes else { return }
      if let onArchivedOrTrashed { onArchivedOrTrashed() } else { dismiss() }
    }
  }

  private func answer(_ message: MailMessageItem, _ mode: String) {
    openCompose(ChatPath.MailComposeRouteTarget(
      account: store.accountRef, folder: store.folder, threadID: store.threadID, replyMessageID: message.id,
      mode: mode))
  }

  private func write(_ to: String, _ subject: String?, _ body: String?) {
    openCompose(ChatPath.MailComposeRouteTarget(
      account: store.accountRef, folder: store.folder, to: to, subject: subject, body: body))
  }

  /// Writes the email that did not arrive once more. Only the original says what it was: the report's own
  /// text is the mail server's and must not go to anyone.
  private func resend(_ report: MailMessageItem) {
    func bare(_ id: String?) -> String { (id ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "<> ")) }
    let name = bare(report.deliveryReport?.originalMessageId)
    let original = name.isEmpty ? nil : store.conversation?.messages.first { bare($0.messageId) == name }
    write(
      report.deliveryReport?.finalRecipient ?? original?.to.first ?? "", original?.subject,
      original.map(MailForwardQuote.plain))
  }

  @ViewBuilder private func presented(_ sheet: Sheet) -> some View {
    switch sheet {
    case .ticket:
      MailTicketSheet(
        source: store.source, subject: store.conversation?.messages.first?.subject ?? "",
        snippet: store.listed?.snippet ?? "",
        hasAttachments: store.conversation?.messages.contains { !$0.attachments.isEmpty } == true, made: show)
        .environmentObject(palette)
    case .finance(let message, let file):
      MailFinanceSheet(source: store.source, message: message, file: file, made: show).environmentObject(palette)
    case .share:
      MailShareSheet(source: store.source, subject: store.subject, made: show).environmentObject(palette)
    case .document(let message, let file):
      SaveToDocumentsSheet(source: store.source, messageID: message.id, attachment: file, made: show)
        .environmentObject(palette)
    case .question:
      MailAskAgentSheet(
        api: store.api,
        context: MailQuestionContext(
          mailbox: store.account?.displayLabel ?? store.accountRef.accountID, source: store.accountRef.source,
          folder: store.folder, thread: store.threadID, subject: store.subject),
        open: navigate)
        .environmentObject(palette)
    }
  }

  /// What was made, and the way to it.
  private func show(_ result: MailBridgeResult) {
    toast = NessieToast(
      result.sentence, actionTitle: result.path.isEmpty ? nil : result.action, duration: 8,
      action: result.path.isEmpty ? nil : { navigate(result.path) })
  }
}

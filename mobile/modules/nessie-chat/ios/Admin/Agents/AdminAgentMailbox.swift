import NessieUI
import SwiftUI

/// The mail an agent received and sent, and what was held back from it.
struct AdminAgentMailbox: View {
  let session: AdminSession
  let agentID: String
  @State private var name = ""
  @State private var version = 0

  private var title: String {
    adminText("agents.mailbox.title", ["name": name.isEmpty ? adminText("agents.detail.title") : name])
  }

  var body: some View {
    AdminScreen(title: title, path: session.route.path, onRefresh: { await reload() }) {
      AdminAgentLoad(
        session: session, path: AdminAgentPath.mailbox(agentID), version: version,
        failure: adminText("agents.mailbox.loadFailed")
      ) { answer in
        let mailbox = answer["data"]
        if mailbox == .null {
          AdminAgentNote(adminText("agents.mailbox.noAddressHelp"))
          NessieSection {
            NessieListRow(adminText("agents.mailbox.openAccess"), leading: .icon(.key), accessory: .chevron) {
              session.open("/admin/agents/" + AdminAgentPath.part(agentID) + "?tab=access")
            }
          }
        } else if mailbox["agentId"].text == agentID {
          AdminAgentMail(session: session, mailbox: mailbox, refresh: version)
        } else {
          NessieEmptyState(adminText("agents.mailbox.loadFailed"), icon: .mail)
        }
      }
    }
    .task(id: agentID) {
      let agent = try? await session.get(AdminAgentPath.agent(agentID))
      if !Task.isCancelled, let agent { name = AdminAgentRecord(agent).name }
    }
  }

  @MainActor private func reload() async { version += 1 }
}

private enum AdminAgentMailFolder: String, CaseIterable {
  case inbox, sent, quarantine, spam

  /// Mail the agent never sees, deleted after a week.
  var held: Bool { self == .quarantine || self == .spam }

  var title: String {
    switch self {
    case .inbox: return adminText("agents.mailbox.inbox")
    case .sent: return adminText("agents.mailbox.sent")
    case .quarantine: return adminText("agents.mailbox.quarantine")
    case .spam: return adminText("agents.mailbox.spam")
    }
  }

  var retention: String {
    self == .spam ? adminText("agents.mailbox.spamRetention") : adminText("agents.mailbox.quarantineRetention")
  }
}

private struct AdminAgentMail: View {
  private struct Reading: Equatable {
    let conversation: String
    /// The message to show first, or empty for the newest.
    let message: String
  }

  let session: AdminSession
  let mailbox: ChatValue
  let refresh: Int
  @State private var folder: AdminAgentMailFolder
  @State private var typed: String
  @State private var query: String
  @State private var reading: Reading?
  @State private var subject = ""
  @State private var notice: String?
  @State private var version = 0

  init(session: AdminSession, mailbox: ChatValue, refresh: Int) {
    self.session = session
    self.mailbox = mailbox
    self.refresh = refresh
    let asked = session.query["q"]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    _folder = State(initialValue: AdminAgentMailFolder(rawValue: session.query["mailboxFilter"] ?? "") ?? .inbox)
    _typed = State(initialValue: asked)
    _query = State(initialValue: asked)
    let conversation = session.query["conversation"] ?? ""
    _reading = State(initialValue: conversation.isEmpty
      ? nil : Reading(conversation: conversation, message: session.query["message"] ?? ""))
  }

  private var base: String { AdminAgentPath.mailbox(mailbox["agentId"].text) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieListRow(
          mailbox["address"].text, subtitle: mailbox["enabled"].yes ? nil : adminText("agents.email.disabledHelp"),
          leading: .icon(.mail), subtitleLines: 4)
      }
      NessieTabStrip(
        selection: Binding(get: { folder }, set: { choose($0) }),
        tabs: AdminAgentMailFolder.allCases.map { NessieTab($0, $0.title) }
      )
      .accessibilityLabel(adminText("agents.mailbox.filter"))
      if let notice { AdminAgentNote(notice, tone: .success, onDismiss: { self.notice = nil }) }
      if folder.held {
        AdminAgentLine(folder.retention)
      } else {
        NessieSearchField(text: $typed, placeholder: adminText("agents.mailbox.search"), onSubmit: search)
          .nessiePageMargin()
          .onChange(of: typed) { if typed.isEmpty { query = "" } }
      }
      if query.isEmpty || folder.held { conversations } else { results }
    }
    .nessieSheet(
      subject.isEmpty ? adminText("mailConnections.mail.conversation") : subject,
      isPresented: $reading.adminAgentShown(), size: .large
    ) {
      if let reading {
        AdminAgentMailThread(
          session: session, mailbox: mailbox, folder: folder, conversation: reading.conversation,
          first: reading.message, subject: $subject, finished: finished)
      }
    }
  }

  private func choose(_ next: AdminAgentMailFolder) {
    guard next != folder else { return }
    folder = next
    typed = ""
    query = ""
    notice = nil
  }

  private func search() {
    notice = nil
    query = typed.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private func read(_ conversation: String, _ message: String, _ about: String) {
    notice = nil
    subject = about
    reading = Reading(conversation: conversation, message: message)
  }

  private func finished(_ words: String) {
    reading = nil
    notice = words
    version += 1
  }

  private func title(_ row: ChatValue) -> String {
    let subject = row["subject"].text
    return subject.isEmpty ? adminText("mailConnections.mail.noSubject") : subject
  }

  private var conversations: some View {
    AdminAgentFeed(
      session: session, path: AdminAgentPath.query(base + "/conversations", [("filter", folder.rawValue)]),
      version: version + refresh, failure: adminText("agents.mailbox.loadFailed")
    ) { rows in
      if rows.isEmpty {
        NessieEmptyState(adminText("agents.mailbox.noConversations"), icon: .mail)
      } else {
        NessieSection { ForEach(rows, id: \.id) { conversation($0) } }
      }
    }
  }

  private func conversation(_ row: ChatValue) -> some View {
    let count = AdminAgentWords.number(row["messageCount"].count)
    return NessieListRow(
      title(row),
      subtitle: AdminAgentWords.joined([
        AdminAgentWords.list(row["participants"].items.map(\.text)), row["snippet"].text,
        AdminAgentWords.joined([
          adminText("mailConnections.mail.messageCount", ["count": count]),
          row["awaitingApproval"].yes ? adminText("mailConnections.mail.awaitingApproval") : nil,
          row["hasBounce"].yes ? adminText("mailConnections.mail.deliveryProblem") : nil,
        ]),
      ], "\n"),
      meta: AdminAgentWords.date(row["lastMessageAt"].text), leading: .icon(.conversations), accessory: .chevron,
      subtitleLines: 5
    ) { read(row.id, "", title(row)) }
  }

  private var results: some View {
    AdminAgentLoad(
      session: session, path: AdminAgentPath.query(base + "/search", [("q", query)]), version: version + refresh,
      failure: adminText("agents.mailbox.searchFailed")
    ) { answer in
      let rows = answer["data"]["results"].items
      if rows.isEmpty {
        NessieEmptyState(adminText("agents.mailbox.noResults"), icon: .search)
      } else {
        NessieSection {
          ForEach(rows, id: \.agentMessageID) { row in
            NessieListRow(
              title(row), subtitle: row["snippet"].text, meta: AdminAgentWords.date(row["occurredAt"].text),
              leading: .icon(.mail), accessory: .chevron, subtitleLines: 3
            ) { read(row["conversationId"].text, row.agentMessageID, title(row)) }
          }
        }
      }
    }
  }
}

private extension ChatValue {
  var agentMessageID: String { self["messageId"].text }
}

/// One conversation, a message at a time, with what may be done about the message.
private struct AdminAgentMailThread: View {
  private enum Verb: String { case spam, block, restore, release }

  let session: AdminSession
  let mailbox: ChatValue
  let folder: AdminAgentMailFolder
  let conversation: String
  let first: String
  @Binding var subject: String
  let finished: (String) -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var chosen = ""

  private var base: String { AdminAgentPath.mailbox(mailbox["agentId"].text) }

  var body: some View {
    AdminAgentLoad(
      session: session,
      path: AdminAgentPath.query(
        base + "/conversations/" + AdminAgentPath.part(conversation) + "/messages", [("filter", folder.rawValue)]),
      failure: adminText("agents.mailbox.conversationFailed")
    ) { answer in
      let messages = answer["data"].items
      let wanted = chosen.isEmpty ? first : chosen
      if let message = messages.first(where: { $0.id == wanted }) ?? messages.last {
        if messages.count > 1 { picker(messages, message) }
        reader(message)
      } else {
        NessieEmptyState(adminText("agents.mailbox.selectConversation"), icon: .mail)
      }
    }
  }

  private func picker(_ messages: [ChatValue], _ message: ChatValue) -> some View {
    AdminAgentField(adminText("mailConnections.mail.conversation")) {
      NessieSelect(
        adminText("mailConnections.mail.conversation"),
        selection: Binding(get: { message.id }, set: { if let next = $0 { chosen = next } }),
        options: messages.reversed().map { row in
          let name = row["fromName"].text
          return NessieOption(
            row.id, name.isEmpty ? row["fromAddress"].text : name,
            detail: AdminAgentWords.date(row["occurredAt"].text))
        }
      )
      .disabled(actions.busy != nil)
    }
  }

  @ViewBuilder private func reader(_ message: ChatValue) -> some View {
    let inbound = message["direction"].text == "inbound"
    let address = message["fromAddress"].text
    let given = message["fromName"].text
    let named = inbound && !given.isEmpty
    let addresses = message["toAddresses"].items.map(\.text).joined(separator: ", ")
    NessieSection {
      NessieListRow(
        !inbound ? adminText("mailConnections.mail.youAddress", ["address": address]) : named ? given : address,
        subtitle: AdminAgentWords.joined(
          [named ? address : nil, adminText("mailConnections.mail.toAddresses", ["addresses": addresses])], "\n"),
        meta: AdminAgentWords.date(message["occurredAt"].text), leading: .icon(.person), subtitleLines: 8)
    }
    .onAppear { subject = title(message) }
    if let state = delivery(message["deliveryState"].text) { AdminAgentNote(state, tone: .warning) }
    if inbound, let reason = held(message["holdReason"].text) { AdminAgentNote(reason, tone: .warning) }
    let expires = AdminAgentWords.date(message["spamExpiresAt"].text)
    if inbound, !expires.isEmpty {
      AdminAgentLine(adminText("agents.mailbox.spamExpires", ["date": expires]))
    }
    AdminAgentMailBody(session: session, message: message, inbound: inbound).id(message.id)
    if actions.problem != nil {
      AdminAgentNote(adminText("agents.mailbox.actionFailed"), tone: .danger, onDismiss: { actions.clear() })
    }
    if inbound, mailbox["canManage"].yes {
      ForEach(verbs(message["folder"].text), id: \.self) { verb in
        AdminAgentButton(
          label(verb), destructive: verb == .block || verb == .spam, busy: actions.busy == verb.rawValue,
          enabled: actions.busy == nil
        ) { act(verb, message) }
      }
    }
  }

  private func title(_ message: ChatValue) -> String {
    let subject = message["subject"].text
    return subject.isEmpty ? adminText("mailConnections.mail.noSubject") : subject
  }

  private func act(_ verb: Verb, _ message: ChatValue) {
    actions.run(verb.rawValue, session) {
      try await session.post(base + "/messages/" + AdminAgentPath.part(message.id) + "/" + verb.rawValue)
      finished(done(verb))
    }
  }

  private func verbs(_ folder: String) -> [Verb] {
    switch folder {
    case "inbox": return [.spam, .block]
    case "quarantine": return [.release, .spam, .block]
    case "spam": return [.restore, .block]
    default: return []
    }
  }

  private func label(_ verb: Verb) -> String {
    switch verb {
    case .spam: return adminText("agents.mailbox.markSpam")
    case .block: return adminText("agents.mailbox.block")
    case .restore: return adminText("agents.mailbox.restore")
    case .release: return adminText("agents.mailbox.release")
    }
  }

  private func done(_ verb: Verb) -> String {
    switch verb {
    case .spam: return adminText("agents.mailbox.markedSpam")
    case .block: return adminText("agents.mailbox.blocked")
    case .restore: return adminText("agents.mailbox.restored")
    case .release: return adminText("agents.mailbox.released")
    }
  }

  /// Mail that arrived, or was simply sent, needs no words.
  private func delivery(_ state: String) -> String? {
    switch state {
    case "queued": return adminText("mailConnections.mail.deliveryQueued")
    case "sending": return adminText("mailConnections.mail.deliverySending")
    case "bounced": return adminText("mailConnections.mail.deliveryBounced")
    case "complained": return adminText("mailConnections.mail.deliveryComplained")
    case "delivery_unknown": return adminText("mailConnections.mail.deliveryUnknown")
    default: return nil
    }
  }

  private func held(_ reason: String) -> String? {
    switch reason {
    case "malware": return adminText("agents.mailbox.holdReason.malware")
    case "authentication_failed": return adminText("agents.mailbox.holdReason.authentication_failed")
    case "provider_spam": return adminText("agents.mailbox.holdReason.provider_spam")
    case "user_marked": return adminText("agents.mailbox.holdReason.user_marked")
    case "sender_not_allowed": return adminText("agents.mailbox.holdReason.sender_not_allowed")
    case "sender_unverified": return adminText("agents.mailbox.holdReason.sender_unverified")
    case "blocked_sender": return adminText("agents.mailbox.holdReason.blocked_sender")
    case "rate_limited": return adminText("agents.mailbox.holdReason.rate_limited")
    case "prompt_injection": return adminText("agents.mailbox.holdReason.prompt_injection")
    case "too_long_to_screen": return adminText("agents.mailbox.holdReason.too_long_to_screen")
    default: return nil
    }
  }
}

/// What a message says, with its files. A sender's own pictures wait until the reader asks for them.
private struct AdminAgentMailBody: View {
  @Environment(\.colorScheme) private var scheme
  let session: AdminSession
  let message: ChatValue
  let inbound: Bool
  @State private var revealed = false
  @State private var paper = false

  var body: some View {
    let html = message["htmlBody"].text
    if html.isEmpty {
      MailPlainTextMessageView(text: message["textBody"].text).nessiePageMargin()
    } else {
      if inbound, !revealed, html.contains("data-blocked-src=") {
        AdminAgentNote(adminText("mailConnections.mail.remoteImagesBlocked")) {
          NessieButton(adminText("mailConnections.mail.loadImages"), size: .compact) { revealed = true }
        }
      }
      if scheme == .dark {
        NessieButton(
          paper ? adminText("mailConnections.mail.darkContrast") : adminText("mailConnections.mail.lightPaper"),
          size: .compact
        ) { paper.toggle() }
        .nessiePageMargin()
      }
      ClientsNativeHTMLView(html: html, remoteImages: revealed || !inbound)
        .environment(\.colorScheme, paper ? .light : scheme)
        .background(paper ? NessieTheme.builtIn(.light).content.surface : Color.clear)
        .nessiePageMargin()
    }
    ForEach(message["attachments"].items, id: \.id) { file in
      ChatFile(api: session.api, file: file).nessiePageMargin()
    }
  }
}

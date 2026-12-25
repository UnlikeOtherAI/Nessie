import NessieUI
import SwiftUI

/// What the card knows of one Gmail draft. Gmail holds the text; the message names only the draft.
@MainActor
final class MailDraftCardModel: ObservableObject {
  enum Phase: Equatable {
    case loading
    case shown
    /// The mailbox or the draft is not this person's to read.
    case unavailable
    case failed(String)
  }

  @Published private(set) var phase = Phase.loading
  @Published private(set) var draft: ChatValue = .null
  @Published private(set) var account: MailAccountItem?
  @Published private(set) var state = "draft"
  @Published private(set) var undoUntil: Date?
  @Published private(set) var busy = false
  @Published private(set) var error: String?

  let api: ChatAPI
  let accountID: String
  let draftID: String

  init(api: ChatAPI, accountID: String, draftID: String) {
    self.api = api
    self.accountID = accountID
    self.draftID = draftID
  }

  private static let moving: Set<String> = ["held", "sending", "dispatching", "updating", "checking"]
  private var path: String { "/api/v1/comms/gmail/drafts/" + ChatPath.encodedRouteSegment(draftID) }

  var moves: Bool { Self.moving.contains(state) }
  var canSend: Bool { state == "draft" && draft["editable"].yes && account?.canSend == true }

  /// While a send is under way, asks what becomes of it, as often as the web does.
  func follow() async {
    while moves, !Task.isCancelled, api.isActive {
      try? await Task.sleep(for: .milliseconds(1500))
      if !Task.isCancelled, !busy { await settle() }
    }
  }

  func load() async {
    let accounts: ChatValue
    do { accounts = try await api.get(MailEndpoint.accounts, forceNetwork: true) } catch {
      guard !Task.isCancelled, api.isActive else { return }
      hide(.failed(mailText("draftCard.accessCheckError")))
      return
    }
    guard !Task.isCancelled, api.isActive else { return }
    account = accounts.items.compactMap { MailAccountItem(value: $0) }
      .first { $0.id == accountID && $0.source == "gmail" }
    guard let account, account.canCompose else { return hide(.unavailable) }
    do {
      let found = try await api.get(path, forceNetwork: true)
      guard !Task.isCancelled, api.isActive else { return }
      guard found.id == draftID, found["connectionId"].text == account.id else { return hide(.unavailable) }
      draft = found
      take(found)
      phase = .shown
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      // Sending or discarding uses up Gmail's draft. Its action still says what became of it.
      if let action = await readAction(), action["state"].text != "draft" {
        draft = .null
        take(action)
        phase = .shown
      } else {
        hide(chatAccessLost(error) ? .unavailable : .failed(mailText("draftCard.couldNotLoad")))
      }
    }
  }

  private func hide(_ next: Phase) {
    draft = .null
    phase = next
  }

  private func take(_ action: ChatValue) {
    state = action["state"].text.isEmpty ? "checking" : action["state"].text
    undoUntil = ["held", "sending"].contains(state) ? chatDate(action["sendAfter"].text) : nil
  }

  private func readAction() async -> ChatValue? {
    guard let action = try? await api.get(MailEndpoint.sendAction(draftID), forceNetwork: true),
      action.id == draftID, action["connectionId"].text == accountID, !Task.isCancelled, api.isActive
    else { return nil }
    return action
  }

  private func settle() async {
    guard let action = await readAction() else { return }
    if action["state"].text == "draft" { await load() } else { take(action) }
  }

  func send() async {
    guard canSend, !busy else { return }
    await run {
      let words = ["expectedFingerprint": self.draft["contentFingerprint"].text]
      let answer = try await self.api.get(self.path + "/send", "POST", words)
      self.state = answer["status"].text == "sent" ? "sent" : "sending"
      self.undoUntil = chatDate(answer["sendAfter"].text)
    } refused: { failure in
      failure.code == "DRAFT_CHANGED" ? mailText("draftCard.changed") : MailRefusal.text(failure, "compose.sendFailed")
    }
  }

  func undo() async {
    guard !busy else { return }
    await run {
      _ = try await self.api.get(MailEndpoint.sendAction(self.draftID) + "/undo", "POST", [:])
      await self.load()
    } refused: { failure in
      mailText(failure.status == 409 ? "compose.alreadySent" : "compose.undoFailed")
    }
  }

  func discard() async {
    guard state == "draft", !busy else { return }
    await run {
      self.take(try await self.api.get(self.path, "DELETE"))
    } refused: { _ in mailText("draftCard.discardFailed") }
  }

  /// A lost answer leaves open what happened. The draft's own state says, and until it does nothing is offered:
  /// the server sends a draft once, whatever is pressed.
  private func run(_ change: @escaping () async throws -> Void, refused: (ChatFailure) -> String) async {
    busy = true
    error = nil
    defer { busy = false }
    do { try await change() } catch {
      let failure = error as? ChatFailure ?? ChatFailure(message: "")
      if let action = await readAction() {
        if action["state"].text == "draft" { await load() } else { take(action) }
      } else if !failure.refusedDefinitively { state = "checking" }
      if state == "draft" || failure.refusedDefinitively { self.error = refused(failure) }
    }
  }
}

/// The Gmail draft an agent prepared, where it was asked for (`GmailDraftCardView`): read, sent, edited,
/// discarded, and a send taken back, without leaving the conversation.
struct MailDraftChatCard: View {
  let navigate: (String) -> Void
  let editPath: String
  @StateObject private var model: MailDraftCardModel
  @State private var whole = false
  @State private var discarding = false

  init(card: ChatCardContext, accountID: String, draftID: String, editPath: String) {
    navigate = card.navigate
    self.editPath = editPath
    _model = StateObject(
      wrappedValue: MailDraftCardModel(api: card.api, accountID: accountID, draftID: draftID))
  }

  private var pill: (text: String, tone: ChatCardTone)? {
    switch model.state {
    case "sent": return (mailText("draftCard.sent"), .success)
    case "discarded": return (mailText("draftCard.discarded"), .neutral)
    case "held", "sending", "dispatching": return (mailText("draftCard.sending"), .warning)
    default: return nil
    }
  }

  var body: some View {
    ChatCardShell {
      ChatCardHeader(
        title: mailText("draftCard.title"), pill: model.phase == .shown ? pill?.text : nil,
        tone: pill?.tone ?? .neutral)
      switch model.phase {
      case .loading: NessieSpinner(mailText("draftCard.loading"))
      case .unavailable:
        Text(mailText("draftCard.unavailable")).nessieText(.footnote, .inkMuted)
        settings
      case .failed(let message):
        Text(message).nessieText(.footnote, .inkMuted)
        NessieLink(mailText("draftCard.retry")) { Task { await model.load() } }
      case .shown:
        if model.draft != .null { email }
        progress
        if let error = model.error { NessieNotice(error, tone: .danger) }
        if model.state == "draft" { buttons }
      }
    }
    .task { await model.load() }
    .task(id: model.moves) { await model.follow() }
    .nessieConfirm(
      mailText("compose.leaveTitle"), isPresented: $discarding, confirmTitle: mailText("compose.leaveDiscard"),
      cancelTitle: L("Cancel"), destructive: true
    ) { Task { await model.discard() } }
    .accessibilityIdentifier("nessie.native.mail.draft-card")
  }

  @ViewBuilder private var settings: some View {
    if let account = model.account {
      NessieLink(mailText("mail.openSettings")) { navigate(account.settingsPath) }
    }
  }

  @ViewBuilder private var email: some View {
    let draft = model.draft
    ForEach(["To", "Cc", "Bcc"], id: \.self) { field in
      let people = draft[field.lowercased()].items.map(\.text).filter { !$0.isEmpty }
      if !people.isEmpty {
        HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s8) {
          Text(L(field)).nessieText(.caption, .inkSubtle).frame(width: 40, alignment: .leading)
          Text(verbatim: people.joined(separator: ", ")).nessieText(.caption, .ink).textSelection(.enabled)
        }
      }
    }
    Text(verbatim: draft["subject"].text.isEmpty ? mailText("mail.noSubject") : draft["subject"].text)
      .nessieText(.bodyStrong, .ink)
    Text(verbatim: draft["body"].text).nessieText(.body, .ink).lineLimit(whole ? nil : 12).textSelection(.enabled)
    if draft["body"].text.count > 600 {
      NessieLink(mailText(whole ? "draftCard.showLess" : "draftCard.showFullEmail")) { whole.toggle() }
    }
    ForEach(Array(draft["attachments"].items.enumerated()), id: \.offset) { _, file in
      let bytes = file["sizeBytes"].count
      NessieAttachmentPill(
        name: file["filename"].text, detail: bytes > 0 ? MailDateFormatting.byteCount(bytes) : nil)
    }
  }

  @ViewBuilder private var progress: some View {
    if model.moves {
      TimelineView(.periodic(from: .now, by: 0.5)) { time in
        let waits = model.undoUntil.map { $0 > time.date } ?? false
        VStack(alignment: .leading, spacing: NessieSpace.s8) {
          if waits, let deadline = model.undoUntil {
            Text(MailSendWords.countdown(to: deadline, from: time.date)).nessieText(.label, .inkMuted).monospacedDigit()
            NessieButton(mailText("compose.undoSend"), size: .compact, isLoading: model.busy) {
              Task { await model.undo() }
            }
          } else {
            Text(MailSendWords.sentence(model.state, waits: false)).nessieText(.footnote, .inkMuted)
          }
        }
      }
    } else if ["delivery_unknown", "update_unknown", "failed"].contains(model.state) {
      NessieNotice(MailSendWords.sentence(model.state, waits: false), tone: .warning)
    }
  }

  @ViewBuilder private var buttons: some View {
    if model.account?.canSend != true {
      Text(mailText("compose.sendUnavailable")).nessieText(.footnote, .inkMuted)
      settings
    } else if !model.draft["editable"].yes {
      Text(
        mailText(
          model.draft["unsupportedReason"].text == "attachments"
            ? "compose.attachmentsDraft" : "compose.unsupportedDraft")
      ).nessieText(.footnote, .inkMuted)
      if let gmail = URL(string: "https://mail.google.com/mail/u/0/#drafts") {
        Link(mailText("compose.openGmailDraft"), destination: gmail).nessieText(.labelStrong, .link)
      }
    }
    NessieButtonRow {
      NessieButton(mailText("draftCard.send"), variant: .primary, size: .compact, isLoading: model.busy) {
        Task { await model.send() }
      }
      .disabled(!model.canSend)
      NessieButton(mailText("draftCard.edit"), size: .compact) { navigate(editPath) }
      NessieButton(mailText("compose.leaveDiscard"), variant: .plain, size: .compact, destructive: true) {
        discarding = true
      }
    }
    .disabled(model.busy)
  }
}

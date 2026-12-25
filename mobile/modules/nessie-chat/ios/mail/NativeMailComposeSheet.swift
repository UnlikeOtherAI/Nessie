import NessieUI
import SwiftUI

struct MailComposeSheetToken: Identifiable {
  let id = UUID()
  let target: ChatPath.MailComposeRouteTarget
}

/// The one composer: a new email, an answer, a forward, a provider's draft, or an agent's card being edited.
struct NativeMailComposeSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  private let target: ChatPath.MailComposeRouteTarget
  private let onSent: (() -> Void)?
  /// Leaves the composer for another screen. What is written stays kept.
  private let navigate: (String) -> Void
  @StateObject private var model: MailComposeModel
  @State private var dictation: ChatDictation
  @State private var detent: PresentationDetent = .large
  @State private var leaving = false
  @State private var connecting = false

  init(
    api: ChatAPI, target: ChatPath.MailComposeRouteTarget, onSent: (() -> Void)? = nil,
    navigate: @escaping (String) -> Void
  ) {
    self.target = target
    self.onSent = onSent
    self.navigate = navigate
    _model = StateObject(wrappedValue: MailComposeModel(api: api, target: target))
    _dictation = State(initialValue: ChatDictation(api: api))
  }

  private var title: String {
    if target.mode == "forward" { return mailText("compose.forward") }
    if target.replies { return mailText(target.answersAll ? "compose.replyAll" : "compose.reply") }
    return mailText("mail.newEmail")
  }

  var body: some View {
    NavigationStack {
      content
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(palette.surface)
        .foregroundStyle(palette.text)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(model.phase == .editing ? L("Cancel") : L("Close")) { leave() }.disabled(model.busy)
          }
          if model.phase == .editing {
            ToolbarItem(placement: .confirmationAction) {
              Button { Task { await model.send() } } label: {
                if model.busy { ProgressView().controlSize(.small) } else { Text(L("Send")).bold() }
              }
              .disabled(!model.canSend)
              .accessibilityLabel(model.busy ? mailText("compose.sending") : mailText("compose.send"))
            }
          }
        }
    }
    .mailConnect(api: model.api, isPresented: $connecting, navigate: navigate) { Task { await model.load() } }
    .nessieAppearance(palette)
    .tint(palette.link)
    .task {
      model.onSent = onSent
      if model.phase == .loading { await model.load() }
    }
    .onChange(of: model.closed) { _, closed in if closed { dismiss() } }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { model.resume() } else if phase == .background { model.persist() }
    }
    .onDisappear {
      model.suspend()
      dictation.cancel()
    }
    .confirmationDialog(mailText("compose.leaveTitle"), isPresented: $leaving, titleVisibility: .visible) {
      Button(L("Save")) { dismiss() }
      Button(mailText("compose.leaveDiscard"), role: .destructive) {
        model.discard()
        dismiss()
      }
      Button(mailText("compose.leaveStay"), role: .cancel) {}
    } message: { Text(L("Your draft stays in the app.")) }
    .presentationDetents([.medium, .large], selection: $detent)
    .presentationBackgroundInteraction(.enabled(upThrough: .medium))
    .interactiveDismissDisabled(model.busy || !model.pendingFiles.isEmpty)
    .presentationBackground { palette.surface }
  }

  @ViewBuilder private var content: some View {
    switch model.phase {
    case .loading:
      NessieSkeleton(.detail).padding(.top, NessieSpace.s16)
    case .failed(let message):
      VStack(spacing: NessieSpace.s12) {
        NessieErrorState(message) { Task { await model.load() } }
        if let account = model.account {
          NessieLink(mailText("mail.openSettings")) { navigate(account.settingsPath) }
        }
      }
    case .refused(let message):
      if let account = model.account {
        NessieEmptyState(message, icon: .mail) {
          NessieButton(mailText("mail.openSettings")) { navigate(account.settingsPath) }
        }
      } else if model.accounts.isEmpty {
        NessieEmptyState(mailText("mail.emptyTitle"), message: message, icon: .mail) {
          NessieButton(mailText("mail.connectOwn"), variant: .primary) { connecting = true }
        }
      } else { NessieEmptyState(message, icon: .mail) }
    case .editing:
      MailComposeFieldsView(model: model, dictation: dictation, open: navigate)
    case .unsupported(let message, let files):
      ScrollView {
        VStack(alignment: .leading, spacing: NessieSpace.s12) {
          NessieNotice(message, tone: .warning)
          ForEach(Array(files.enumerated()), id: \.offset) { NessieAttachmentPill(name: $0.element) }
          if let gmail = URL(string: "https://mail.google.com/mail/u/0/#drafts") {
            Link(mailText("compose.openGmailDraft"), destination: gmail).nessieText(.labelStrong, .link)
          }
        }
        .padding(.vertical, NessieSpace.s16)
        .nessiePageMargin()
      }
    case .outcome:
      MailComposeOutcomeView(model: model)
    }
  }

  private func leave() {
    if model.hasEdits { leaving = true } else { dismiss() }
  }
}

private struct MailComposeOutcomeView: View {
  @ObservedObject var model: MailComposeModel

  private func waits(_ now: Date) -> Bool { model.receipt.undoDeadline.map { $0 > now } ?? false }

  private var next: String? {
    switch model.receipt.state {
    case "delivery_unknown": return mailText("compose.checkedSent")
    case "update_unknown": return mailText(model.source == "gmail" ? "compose.checkedGmail" : "compose.checkedSent")
    case "sent", "discarded", "acknowledged": return mailText("mail.newEmail")
    default: return nil
    }
  }

  var body: some View {
    ScrollView {
      TimelineView(.periodic(from: .now, by: 0.5)) { time in
        VStack(alignment: .leading, spacing: NessieSpace.s12) {
          NessieNotice(
            MailSendWords.sentence(model.receipt.state, waits: waits(time.date)),
            tone: next == nil || model.receipt.state == "sent" ? .info : .warning)
            .accessibilityIdentifier("nessie.native.mail.compose.outcome")
          if waits(time.date), let deadline = model.receipt.undoDeadline {
            Text(MailSendWords.countdown(to: deadline, from: time.date))
              .nessieText(.label, .inkMuted).monospacedDigit()
            NessieButton(mailText("compose.undoSend"), isLoading: model.busy) { Task { await model.undo() } }
          } else if model.receipt.pending { NessieSpinner() }
          if let error = model.error { NessieNotice(error, tone: .danger) }
          if let next { NessieButton(next) { Task { await model.startNew() } } }
        }
        .padding(.vertical, NessieSpace.s16)
        .nessiePageMargin()
      }
    }
  }
}

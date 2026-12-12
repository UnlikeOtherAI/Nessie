import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

private struct MailFilePickerView: UIViewControllerRepresentable {
  let onPick: ([URL]) -> Void
  let onCancel: () -> Void

  func makeCoordinator() -> Coordinator {
    Coordinator(onPick: onPick, onCancel: onCancel)
  }

  func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
    let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
    picker.allowsMultipleSelection = true
    picker.delegate = context.coordinator
    return picker
  }

  func updateUIViewController(_ uiViewController: UIDocumentPickerViewController, context: Context) {}

  final class Coordinator: NSObject, UIDocumentPickerDelegate {
    let onPick: ([URL]) -> Void
    let onCancel: () -> Void

    init(onPick: @escaping ([URL]) -> Void, onCancel: @escaping () -> Void) {
      self.onPick = onPick
      self.onCancel = onCancel
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
      onPick(urls)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
      onCancel()
    }
  }
}

private struct UploadedComposeAttachment: Identifiable, Equatable {
  let id: String
  let filename: String
}

private struct ForwardedComposeAttachment: Identifiable, Equatable {
  let source: String
  let accountID: String
  let threadID: String
  let messageID: String
  let attachmentIndex: Int
  let folder: String?
  let filename: String
  let sizeBytes: Int

  var id: String { "\(source):\(accountID):\(messageID):\(attachmentIndex)" }

  var payload: [String: Any] {
    var obj: [String: Any] = [
      "source": source,
      "accountId": accountID,
      "threadId": threadID,
      "messageId": messageID,
      "attachmentIndex": attachmentIndex,
    ]
    if let folder, !folder.isEmpty { obj["folder"] = folder }
    return obj
  }
}

private struct ContactSuggestion: Identifiable, Equatable {
  let email: String
  let name: String
  let source: String
  var id: String { email }
}

struct MailComposeSheetToken: Identifiable {
  let id = UUID()
  let target: ChatPath.MailComposeRouteTarget
}

private struct HeldMailSend: Equatable {
  let actionID: String
  let sendAfter: Date
  var secondsRemaining: Int
}

struct NativeMailComposeSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss

  let api: ChatAPI
  let target: ChatPath.MailComposeRouteTarget
  var onSent: (() -> Void)? = nil

  @State private var detent: PresentationDetent = .large
  @State private var accounts: [MailAccountItem] = []
  @State private var selectedAccountKey = ""
  @State private var toRecipients: [String] = []
  @State private var ccRecipients: [String] = []
  @State private var bccRecipients: [String] = []
  @State private var toDraft = ""
  @State private var ccDraft = ""
  @State private var bccDraft = ""
  @State private var showCcBcc = false
  @State private var subject = ""
  @State private var bodyText = ""
  @State private var format = "rich"
  @State private var includeSignature = true
  @State private var providerThreadID: String?
  @State private var inReplyTo: String?

  @State private var uploadedAttachments: [UploadedComposeAttachment] = []
  @State private var documentAttachments: [NessiePickedDocument] = []
  @State private var forwardedAttachments: [ForwardedComposeAttachment] = []

  @State private var draftID: String?
  @State private var expectedFingerprint: String?
  @State private var draftIdempotencyKey = UUID().uuidString.lowercased()
  @State private var sendIdempotencyKey = UUID().uuidString.lowercased()
  @State private var autosaveTask: Task<Void, Never>?
  @State private var savingDraft = false
  @State private var draftSavedAt: Date?

  @State private var teamContacts: [ContactSuggestion] = []
  @State private var crmContacts: [ContactSuggestion] = []
  @State private var threadCorrespondents: [ContactSuggestion] = []
  @State private var activeRecipientField: String?
  @State private var confirmingSend = false

  @State private var showPhotoPicker = false
  @State private var selectedPhotos: [PhotosPickerItem] = []
  @State private var showFilePicker = false
  @State private var showDocumentPicker = false
  @State private var uploadingFiles = false

  @State private var loadingInitial = false
  @State private var sending = false
  @State private var heldSend: HeldMailSend?
  @State private var undoTimer: Task<Void, Never>?
  @State private var undoing = false
  @State private var error: String?

  @State private var dictation: ChatDictation

  init(api: ChatAPI, target: ChatPath.MailComposeRouteTarget, onSent: (() -> Void)? = nil) {
    self.api = api
    self.target = target
    self.onSent = onSent
    _dictation = State(initialValue: ChatDictation(api: api))
    _draftID = State(initialValue: target.draftID)
    _subject = State(initialValue: target.subject ?? "")
    _bodyText = State(initialValue: target.body ?? "")
    if let rawTo = target.to, !rawTo.isEmpty {
      let parsed = rawTo.split(separator: ",").map { MailAddressParser.parse(String($0)) }
        .compactMap(\.email)
      _toRecipients = State(initialValue: parsed)
    }
  }

  private var selectedAccount: MailAccountItem? {
    accounts.first { $0.key == selectedAccountKey }
  }

  private var totalAttachmentCount: Int {
    uploadedAttachments.count + documentAttachments.count + forwardedAttachments.count
  }

  private var invalidRecipients: [String] {
    (toRecipients + ccRecipients + bccRecipients).filter { !MailAddressParser.isValidEmail($0) }
  }

  private var suggestions: [ContactSuggestion] {
    let query: String
    switch activeRecipientField {
    case "to": query = toDraft
    case "cc": query = ccDraft
    case "bcc": query = bccDraft
    default: query = ""
    }
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !trimmed.isEmpty else { return [] }
    let used = Set(toRecipients + ccRecipients + bccRecipients)
    var seen = Set<String>()
    return (threadCorrespondents + teamContacts + crmContacts).filter { candidate in
      guard !used.contains(candidate.email), seen.insert(candidate.email).inserted else { return false }
      return candidate.email.contains(trimmed) || candidate.name.lowercased().contains(trimmed)
    }
    .prefix(6)
    .map { $0 }
  }

  private var navigationTitleText: String {
    switch target.mode {
    case "reply": return L("Reply")
    case "replyAll", "reply_all": return L("Reply All")
    case "forward": return L("Forward")
    default: return L("New email")
    }
  }

  var body: some View {
    NavigationStack {
      VStack(spacing: 0) {
        if let held = heldSend {
          undoSendBanner(held)
        }
        ScrollView {
          VStack(alignment: .leading, spacing: 0) {
            fromRow
            Divider().overlay(palette.divider)
            recipientRow(label: L("To"), fieldID: "to", chips: $toRecipients, draft: $toDraft, showCcToggle: !showCcBcc)
            Divider().overlay(palette.divider)
            if showCcBcc {
              recipientRow(label: L("Cc"), fieldID: "cc", chips: $ccRecipients, draft: $ccDraft, showCcToggle: false)
              Divider().overlay(palette.divider)
              recipientRow(label: L("Bcc"), fieldID: "bcc", chips: $bccRecipients, draft: $bccDraft, showCcToggle: false)
              Divider().overlay(palette.divider)
            }
            if !suggestions.isEmpty {
              suggestionsStrip
              Divider().overlay(palette.divider)
            }
            subjectRow
            Divider().overlay(palette.divider)
            if totalAttachmentCount > 0 || uploadingFiles {
              attachmentStrip
              Divider().overlay(palette.divider)
            }
            formattingAndDictationBar
            Divider().overlay(palette.divider)
            bodyEditor
            if let error {
              Text(error)
                .font(.caption)
                .foregroundStyle(palette.danger)
                .padding(.horizontal, 16)
                .padding(.bottom, 10)
            }
          }
        }
        .background(palette.surface)
      }
      .foregroundStyle(palette.text)
      .navigationTitle(navigationTitleText)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Cancel")) {
            dictation.cancel()
            autosaveTask?.cancel()
            dismiss()
          }
          .disabled(heldSend != nil || sending)
        }
        ToolbarItem(placement: .confirmationAction) {
          Button {
            Task { await sendMail() }
          } label: {
            if sending {
              ProgressView().controlSize(.small)
            } else {
              Text(L("Send")).bold()
            }
          }
          .disabled(sending || heldSend != nil || loadingInitial || selectedAccount == nil)
        }
      }
      .task { await bootstrap() }
      .onDisappear {
        autosaveTask?.cancel()
        undoTimer?.cancel()
        dictation.cancel()
      }
      .photosPicker(isPresented: $showPhotoPicker, selection: $selectedPhotos, maxSelectionCount: 10)
      .onChange(of: selectedPhotos) { _, items in
        guard !items.isEmpty else { return }
        Task { await uploadPhotos(items) }
      }
      .sheet(isPresented: $showFilePicker) {
        MailFilePickerView(
          onPick: { urls in
            showFilePicker = false
            Task { await uploadFiles(urls) }
          },
          onCancel: { showFilePicker = false }
        )
      }
      .sheet(isPresented: $showDocumentPicker) {
        NessieDocumentPickerSheet(
          api: api,
          onAttachCopy: { doc in
            if totalAttachmentCount < 10, !documentAttachments.contains(where: { $0.id == doc.id }) {
              documentAttachments.append(doc)
              scheduleAutosave()
            }
          },
          onInsertLink: { doc in
            let link = "[\(doc.title)](/documents/\(doc.spaceID)/\(doc.id))"
            bodyText = bodyText.isEmpty ? link : bodyText + "\n" + link
            scheduleAutosave()
          }
        )
        .environmentObject(palette)
      }
    }
    .tint(palette.link)
    .presentationDetents([.medium, .large], selection: $detent)
    .presentationBackgroundInteraction(.enabled(upThrough: .medium))
    .interactiveDismissDisabled(heldSend != nil || sending)
    .presentationBackground { palette.surface }
  }

  private var fromRow: some View {
    HStack(spacing: 10) {
      Text(L("From"))
        .font(.subheadline)
        .foregroundStyle(palette.textMuted)
        .frame(width: 58, alignment: .leading)
      if accounts.isEmpty {
        Text(loadingInitial ? L("Loading") : L("No send-enabled mailbox"))
          .font(.subheadline)
          .foregroundStyle(palette.textMuted)
      } else if target.mode == "reply" || target.mode == "replyAll" || target.mode == "reply_all", let acc = selectedAccount {
        HStack(spacing: 4) {
          Text(acc.address).font(.subheadline).lineLimit(1)
          if acc.isPersonal {
            Image(systemName: "lock").font(.caption2).foregroundStyle(palette.textMuted)
          }
        }
      } else {
        Picker(L("From"), selection: Binding(get: { selectedAccountKey }, set: selectAccount)) {
          ForEach(accounts, id: \.key) { account in
            Text("\(account.displayLabel) <\(account.address)>")
              .tag(account.key)
          }
        }
        .labelsHidden()
      }
      Spacer()
      if savingDraft {
        ProgressView().controlSize(.mini)
      } else if draftSavedAt != nil {
        Text(L("Draft saved"))
          .font(.caption2)
          .foregroundStyle(palette.textMuted)
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
  }

  private func recipientRow(
    label: String,
    fieldID: String,
    chips: Binding<[String]>,
    draft: Binding<String>,
    showCcToggle: Bool
  ) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .center, spacing: 8) {
        Text(label)
          .font(.subheadline)
          .foregroundStyle(palette.textMuted)
          .frame(width: 58, alignment: .leading)
        TextField(L("Add recipient"), text: draft)
          .font(.subheadline)
          .keyboardType(.emailAddress)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .onChange(of: draft.wrappedValue) { _, newValue in
            activeRecipientField = fieldID
            if newValue.contains(",") || newValue.contains(" ") {
              commitDraftRecipients(draft: draft, into: chips)
            }
            Task { await searchContacts(query: draft.wrappedValue) }
          }
          .onSubmit {
            commitDraftRecipients(draft: draft, into: chips)
          }
        if showCcToggle {
          Button(L("Cc/Bcc")) {
            withAnimation(.easeInOut(duration: 0.15)) { showCcBcc = true }
          }
          .font(.caption.weight(.semibold))
          .foregroundStyle(palette.link)
        }
      }
      if !chips.wrappedValue.isEmpty {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 6) {
            ForEach(chips.wrappedValue, id: \.self) { address in
              let valid = MailAddressParser.isValidEmail(address)
              HStack(spacing: 4) {
                Text(address)
                  .font(.caption.weight(.medium))
                  .foregroundStyle(valid ? palette.text : palette.danger)
                Button {
                  chips.wrappedValue.removeAll { $0 == address }
                  scheduleAutosave()
                } label: {
                  Image(systemName: "xmark.circle.fill")
                    .font(.caption2)
                    .foregroundStyle(palette.textMuted)
                }
                .buttonStyle(.plain)
              }
              .padding(.horizontal, 8)
              .padding(.vertical, 4)
              .background(
                valid ? palette.controlSurface : palette.danger.opacity(0.14),
                in: Capsule()
              )
            }
          }
          .padding(.leading, 66)
        }
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 9)
  }

  private var suggestionsStrip: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        ForEach(suggestions) { contact in
          Button {
            applySuggestion(contact.email)
          } label: {
            VStack(alignment: .leading, spacing: 1) {
              Text(contact.name.isEmpty ? contact.email : contact.name)
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.text)
              if !contact.name.isEmpty && contact.name != contact.email {
                Text(contact.email)
                  .font(.caption2)
                  .foregroundStyle(palette.textMuted)
              }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 8))
          }
          .buttonStyle(.plain)
        }
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 8)
    }
    .background(palette.surface)
  }

  private var subjectRow: some View {
    HStack(spacing: 10) {
      Text(L("Subject"))
        .font(.subheadline)
        .foregroundStyle(palette.textMuted)
        .frame(width: 58, alignment: .leading)
      TextField(L("Subject"), text: $subject)
        .accessibilityIdentifier("nessie.native.mail.compose.subject")
        .font(.subheadline)
        .onChange(of: subject) { _, _ in scheduleAutosave() }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
  }

  private var attachmentStrip: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        if uploadingFiles {
          ProgressView().controlSize(.small)
        }
        ForEach(uploadedAttachments) { item in
          attachmentChip(title: item.filename, systemImage: "paperclip") {
            uploadedAttachments.removeAll { $0.id == item.id }
            scheduleAutosave()
          }
        }
        ForEach(documentAttachments) { doc in
          attachmentChip(title: doc.title, systemImage: "doc.text") {
            documentAttachments.removeAll { $0.id == doc.id }
            scheduleAutosave()
          }
        }
        ForEach(forwardedAttachments) { item in
          attachmentChip(title: item.filename, systemImage: "arrowshape.turn.up.right") {
            forwardedAttachments.removeAll { $0.id == item.id }
            scheduleAutosave()
          }
        }
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 8)
    }
  }

  private func attachmentChip(title: String, systemImage: String, onRemove: @escaping () -> Void) -> some View {
    HStack(spacing: 5) {
      Image(systemName: systemImage).font(.caption2).foregroundStyle(palette.link)
      Text(title).font(.caption).lineLimit(1)
      Button(action: onRemove) {
        Image(systemName: "xmark.circle.fill").font(.caption2).foregroundStyle(palette.textMuted)
      }
      .buttonStyle(.plain)
    }
    .padding(.horizontal, 9)
    .padding(.vertical, 5)
    .background(palette.controlSurface, in: Capsule())
  }

  private var formattingAndDictationBar: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 10) {
        Menu {
          Button {
            showDocumentPicker = true
          } label: {
            Label(L("Attach from Nessie Documents"), systemImage: "doc.text")
          }
          Button {
            showFilePicker = true
          } label: {
            Label(L("Choose File"), systemImage: "folder")
          }
          Button {
            showPhotoPicker = true
          } label: {
            Label(L("Choose Photo"), systemImage: "photo")
          }
        } label: {
          Label(L("Attach"), systemImage: "paperclip")
            .font(.caption.weight(.semibold))
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(palette.controlSurface, in: Capsule())
        }
        .disabled(totalAttachmentCount >= 10)

        Button {
          Task {
            await dictation.toggle { transcript in
              bodyText = bodyText.isEmpty ? transcript : bodyText + (bodyText.hasSuffix("\n") ? "" : " ") + transcript
              scheduleAutosave()
            }
          }
        } label: {
          HStack(spacing: 4) {
            Image(systemName: dictation.active ? "stop.circle.fill" : "mic")
              .foregroundStyle(dictation.active ? palette.danger : palette.link)
            if dictation.state == .recording {
              Text(String(format: "%d:%02d", dictation.seconds / 60, dictation.seconds % 60))
                .font(.caption2.monospacedDigit())
            } else if dictation.state == .transcribing {
              ProgressView().controlSize(.mini)
            }
          }
          .padding(.horizontal, 10)
          .padding(.vertical, 6)
          .background(palette.controlSurface, in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L("Dictation"))

        formatTokenButton(symbol: "bold", label: L("Bold")) { wrapSelection("**") }
        formatTokenButton(symbol: "italic", label: L("Italic")) { wrapSelection("*") }
        formatTokenButton(symbol: "list.bullet", label: L("List")) { appendLine("- ") }
        formatTokenButton(symbol: "text.quote", label: L("Quote")) { appendLine("> ") }

        Button {
          format = format == "rich" ? "plain" : "rich"
        } label: {
          Text(L(format == "rich" ? "Rich" : "Plain"))
            .font(.caption.weight(.medium))
            .foregroundStyle(palette.textMuted)
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(palette.controlSurface, in: Capsule())
        }
        .buttonStyle(.plain)

        Button {
          includeSignature.toggle()
        } label: {
          Label(L("Signature"), systemImage: includeSignature ? "checkmark.circle.fill" : "circle")
            .font(.caption)
            .foregroundStyle(includeSignature ? palette.contentAccent : palette.textMuted)
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(palette.controlSurface, in: Capsule())
        }
        .buttonStyle(.plain)
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 8)
    }
    .alert(
      L("Dictation"),
      isPresented: Binding(get: { dictation.question != nil }, set: { if !$0 { dictation.question = nil } }),
      presenting: dictation.question
    ) { question in
      if question.canSetUp {
        Button(L("Set up dictation")) { Task { await dictation.setUpDevice() } }
      }
      if question.canUseTeam {
        Button(L("Use team voice model")) { Task { await dictation.useTeamModel() } }
      }
      Button(L("Cancel"), role: .cancel) {}
    } message: { _ in
      Text(L("Local dictation is not ready on this iPhone yet."))
    }
  }

  private func formatTokenButton(symbol: String, label: String, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Image(systemName: symbol)
        .font(.caption)
        .foregroundStyle(palette.text)
        .frame(width: 28, height: 28)
        .background(palette.controlSurface, in: Circle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
  }

  private var bodyEditor: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let dictError = dictation.error {
        Text(dictError)
          .font(.caption)
          .foregroundStyle(palette.danger)
          .padding(.horizontal, 16)
      }
      ZStack(alignment: .topLeading) {
        if bodyText.isEmpty {
          Text(L("Write your message…"))
            .font(.body)
            .foregroundStyle(palette.textMuted)
            .padding(.horizontal, 20)
            .padding(.top, 12)
        }
        TextEditor(text: $bodyText)
          .font(.body)
          .scrollContentBackground(.hidden)
          .frame(minHeight: 220)
          .padding(.horizontal, 12)
          .padding(.vertical, 4)
          .onChange(of: bodyText) { _, _ in scheduleAutosave() }
      }
    }
  }

  private func undoSendBanner(_ held: HeldMailSend) -> some View {
    HStack(spacing: 10) {
      ProgressView().controlSize(.small)
      if confirmingSend || held.secondsRemaining <= 0 {
        Text(L("Sending…"))
          .font(.subheadline.weight(.medium))
      } else {
        Text(String(format: L("Sending in %llds…"), Int64(held.secondsRemaining)))
          .font(.subheadline.weight(.medium))
          .monospacedDigit()
      }
      Spacer()
      if !confirmingSend && held.secondsRemaining > 0 {
        Button(L("Undo")) {
          Task { await undoHeldSend(held) }
        }
        .font(.subheadline.bold())
        .buttonStyle(.borderedProminent)
        .tint(palette.contentAccent)
        .disabled(undoing)
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
    .background(palette.controlSurface)
  }

  // MARK: - Data & Actions

  private func bootstrap() async {
    loadingInitial = true
    defer { loadingInitial = false }
    do {
      async let accountsVal = api.get("/api/v1/comms/mail/accounts")
      async let usersVal = try? api.get("/api/v1/identity/users")
      let loadedAccounts = try await accountsVal.items.compactMap { MailAccountItem(value: $0) }
        .filter { $0.canSend && $0.status == "active" }
      accounts = loadedAccounts
      if let targetAcc = target.account,
         let matched = loadedAccounts.first(where: { $0.source == targetAcc.source && $0.id == targetAcc.accountID }) {
        selectedAccountKey = matched.key
      } else if let first = loadedAccounts.first {
        selectedAccountKey = first.key
      }
      if let users = await usersVal?.items {
        teamContacts = users.compactMap { user in
          let email = user["email"].text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
          guard MailAddressParser.isValidEmail(email) else { return nil }
          return ContactSuggestion(email: email, name: user["displayName"].text, source: "team")
        }
      }
      if let draftID = target.draftID, let acc = selectedAccount {
        await hydrateExistingDraft(draftID: draftID, account: acc)
      } else if let acc = selectedAccount, let threadID = target.threadID {
        await hydrateThreadContext(account: acc, threadID: threadID)
      }
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func selectAccount(_ key: String) {
    guard selectedAccountKey != key else { return }
    selectedAccountKey = key
    draftID = nil
    expectedFingerprint = nil
    draftIdempotencyKey = UUID().uuidString.lowercased()
    scheduleAutosave()
  }

  private func hydrateExistingDraft(draftID: String, account: MailAccountItem) async {
    let src = encodedSegment(account.source)
    let acc = encodedSegment(account.id)
    let initial = (to: toRecipients, cc: ccRecipients, bcc: bccRecipients, subject: subject, body: bodyText)
    guard let draft = try? await api.get("/api/v1/comms/mail/accounts/\(src)/\(acc)/drafts/\(encodedSegment(draftID))"),
      api.isActive, !Task.isCancelled, selectedAccountKey == account.key, self.draftID == draftID else { return }
    // An admitted read can finish after the person has started editing.
    if toRecipients == initial.to && toDraft.isEmpty {
      toRecipients = draft["to"].items.compactMap { MailAddressParser.parse($0.text).email }
    }
    if ccRecipients == initial.cc && ccDraft.isEmpty {
      ccRecipients = draft["cc"].items.compactMap { MailAddressParser.parse($0.text).email }
    }
    if bccRecipients == initial.bcc && bccDraft.isEmpty {
      bccRecipients = draft["bcc"].items.compactMap { MailAddressParser.parse($0.text).email }
    }
    if !ccRecipients.isEmpty || !bccRecipients.isEmpty { showCcBcc = true }
    if subject == initial.subject && !draft["subject"].text.isEmpty { subject = draft["subject"].text }
    if bodyText == initial.body && !draft["body"].text.isEmpty { bodyText = draft["body"].text }
    let fp = draft["contentFingerprint"].text
    if !fp.isEmpty { expectedFingerprint = fp }
  }

  private func hydrateThreadContext(account: MailAccountItem, threadID: String) async {
    let src = encodedSegment(account.source)
    let acc = encodedSegment(account.id)
    var path = "/api/v1/comms/mail/accounts/\(src)/\(acc)/threads/\(encodedSegment(threadID))"
    if let folder = target.folder, !folder.isEmpty,
       let q = folder.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&=+?#"))) {
      path += "?folder=" + q
    }
    guard let convData = try? await api.get(path), let conv = MailConversationItem(value: convData),
      api.isActive, !Task.isCancelled, selectedAccountKey == account.key else { return }
    let messages = conv.messages
    let anchor = target.replyMessageID.flatMap { id in messages.first(where: { $0.id == id }) } ?? messages.last
    guard let anchor else { return }

    // Collect correspondents for autocomplete.
    var foundContacts: [ContactSuggestion] = []
    for msg in messages {
      for raw in ([msg.fromRaw, msg.replyTo].compactMap { $0 } + msg.to + msg.cc) {
        let parsed = MailAddressParser.parse(raw)
        if let email = parsed.email, MailAddressParser.isValidEmail(email) {
          foundContacts.append(ContactSuggestion(email: email, name: parsed.name, source: "thread"))
        }
      }
    }
    threadCorrespondents = foundContacts

    let selfEmail = account.address.lowercased()
    let mode = target.mode ?? "reply"
    providerThreadID = threadID
    inReplyTo = anchor.messageId

    if mode == "reply" {
      if toRecipients.isEmpty && toDraft.isEmpty {
        let replyAddr = MailAddressParser.parse(anchor.replyTo ?? anchor.fromRaw).email
        if let replyAddr, replyAddr != selfEmail {
          toRecipients = [replyAddr]
        } else if let fallbackTo = anchor.to.compactMap({ MailAddressParser.parse($0).email }).first(where: { $0 != selfEmail }) {
          toRecipients = [fallbackTo]
        }
      }
      if subject.isEmpty {
        subject = anchor.subject.lowercased().hasPrefix("re:") ? anchor.subject : "Re: " + anchor.subject
      }
    } else if mode == "replyAll" || mode == "reply_all" {
      if toRecipients.isEmpty && toDraft.isEmpty {
        let primary = MailAddressParser.parse(anchor.replyTo ?? anchor.fromRaw).email
        let allTo = ([primary].compactMap { $0 } + anchor.to.compactMap { MailAddressParser.parse($0).email })
          .filter { $0 != selfEmail }
        toRecipients = Array(NSOrderedSet(array: allTo)) as? [String] ?? allTo
      }
      let extraCc = anchor.cc.compactMap { MailAddressParser.parse($0).email }
        .filter { $0 != selfEmail && !toRecipients.contains($0) }
      if !extraCc.isEmpty && ccRecipients.isEmpty && ccDraft.isEmpty {
        ccRecipients = Array(NSOrderedSet(array: extraCc)) as? [String] ?? extraCc
        showCcBcc = true
      }
      if subject.isEmpty {
        subject = anchor.subject.lowercased().hasPrefix("re:") ? anchor.subject : "Re: " + anchor.subject
      }
    } else if mode == "forward" {
      providerThreadID = nil
      inReplyTo = nil
      if subject.isEmpty {
        subject = anchor.subject.lowercased().hasPrefix("fwd:") ? anchor.subject : "Fwd: " + anchor.subject
      }
      if bodyText.isEmpty {
        let cleanBody = MailAddressParser.cleanSnippet(anchor.body)
        bodyText = "\n\n---------- Forwarded message ----------\nFrom: \(anchor.fromRaw ?? anchor.senderName)\nSubject: \(anchor.subject)\n\n\(cleanBody)"
      }
      forwardedAttachments = anchor.attachments.prefix(10).map { att in
        ForwardedComposeAttachment(
          source: account.source,
          accountID: account.id,
          threadID: threadID,
          messageID: anchor.id,
          attachmentIndex: att.index,
          folder: target.folder,
          filename: att.filename,
          sizeBytes: att.sizeBytes
        )
      }
    }
  }

  private func commitDraftRecipients(draft: Binding<String>, into chips: Binding<[String]>) {
    let raw = draft.wrappedValue
    let tokens = raw
      .components(separatedBy: CharacterSet(charactersIn: ",;\n "))
      .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }
    guard !tokens.isEmpty else {
      draft.wrappedValue = ""
      return
    }
    for token in tokens {
      let email = MailAddressParser.parse(token).email ?? token.lowercased()
      if !chips.wrappedValue.contains(email) {
        chips.wrappedValue.append(email)
      }
    }
    draft.wrappedValue = ""
    scheduleAutosave()
  }

  private func commitAllPendingRecipients() {
    commitDraftRecipients(draft: $toDraft, into: $toRecipients)
    commitDraftRecipients(draft: $ccDraft, into: $ccRecipients)
    commitDraftRecipients(draft: $bccDraft, into: $bccRecipients)
  }

  private func applySuggestion(_ email: String) {
    switch activeRecipientField {
    case "cc":
      if !ccRecipients.contains(email) { ccRecipients.append(email) }
      ccDraft = ""
    case "bcc":
      if !bccRecipients.contains(email) { bccRecipients.append(email) }
      bccDraft = ""
    default:
      if !toRecipients.contains(email) { toRecipients.append(email) }
      toDraft = ""
    }
    scheduleAutosave()
  }

  private func searchContacts(query: String) async {
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.count >= 2, !api.teamID.isEmpty else {
      crmContacts = []
      return
    }
    var components = URLComponents()
    components.path = "/api/v1/comms/contacts/search"
    components.queryItems = [
      URLQueryItem(name: "teamId", value: api.teamID),
      URLQueryItem(name: "q", value: String(trimmed.prefix(200))),
    ]
    guard let path = components.string, let res = try? await api.get(path) else { return }
    crmContacts = res["contacts"].items.compactMap { item in
      let email = item["email"].text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      guard MailAddressParser.isValidEmail(email) else { return nil }
      return ContactSuggestion(email: email, name: item["label"].text, source: "crm")
    }
  }

  private func uploadPhotos(_ items: [PhotosPickerItem]) async {
    uploadingFiles = true
    defer {
      uploadingFiles = false
      selectedPhotos = []
    }
    for (idx, item) in items.enumerated() where totalAttachmentCount < 10 {
      let type = item.supportedContentTypes.first ?? .image
      let name = "photo-\(idx + 1)." + (type.preferredFilenameExtension ?? "jpg")
      let mime = type.preferredMIMEType ?? "image/jpeg"
      if let data = try? await item.loadTransferable(type: Data.self),
         let saved = try? await api.upload(data, name: name, mime: mime),
         !saved.id.isEmpty {
        let filename = saved["filename"].text.isEmpty ? name : saved["filename"].text
        uploadedAttachments.append(UploadedComposeAttachment(id: saved.id, filename: filename))
      }
    }
    scheduleAutosave()
  }

  private func uploadFiles(_ urls: [URL]) async {
    uploadingFiles = true
    defer { uploadingFiles = false }
    for url in urls where totalAttachmentCount < 10 {
      let access = url.startAccessingSecurityScopedResource()
      defer { if access { url.stopAccessingSecurityScopedResource() } }
      let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
      if let data = try? Data(contentsOf: url),
         let saved = try? await api.upload(data, name: url.lastPathComponent, mime: mime),
         !saved.id.isEmpty {
        let filename = saved["filename"].text.isEmpty ? url.lastPathComponent : saved["filename"].text
        uploadedAttachments.append(UploadedComposeAttachment(id: saved.id, filename: filename))
      }
    }
    scheduleAutosave()
  }

  private func buildComposeBody(includeFolder: Bool, idempotencyKey: String?) -> [String: Any] {
    var payload: [String: Any] = [
      "to": toRecipients,
      "subject": subject.replacingOccurrences(of: "\r", with: " ").replacingOccurrences(of: "\n", with: " "),
      "body": bodyText,
      "format": format,
      "includeSignature": includeSignature,
    ]
    if !ccRecipients.isEmpty { payload["cc"] = ccRecipients }
    if !bccRecipients.isEmpty { payload["bcc"] = bccRecipients }
    if !uploadedAttachments.isEmpty { payload["attachmentIds"] = uploadedAttachments.map(\.id) }
    if !documentAttachments.isEmpty { payload["documentIds"] = documentAttachments.map(\.id) }
    if !forwardedAttachments.isEmpty { payload["forwardedAttachments"] = forwardedAttachments.map(\.payload) }
    if let providerThreadID, !providerThreadID.isEmpty { payload["providerThreadId"] = providerThreadID }
    if let inReplyTo, !inReplyTo.isEmpty { payload["inReplyTo"] = inReplyTo }
    if includeFolder, let folder = target.folder, !folder.isEmpty { payload["folder"] = folder }
    if let idempotencyKey { payload["idempotencyKey"] = idempotencyKey }
    return payload
  }

  private func scheduleAutosave() {
    guard let account = selectedAccount, account.source == "gmail" || account.source == "microsoft" else { return }
    guard heldSend == nil else { return }
    autosaveTask?.cancel()
    autosaveTask = Task {
      try? await Task.sleep(for: .milliseconds(1500))
      guard !Task.isCancelled else { return }
      _ = try? await saveDraftIfEligible(account: account)
    }
  }

  @discardableResult
  private func saveDraftIfEligible(account: MailAccountItem) async throws -> (id: String, fingerprint: String)? {
    guard account.source == "gmail" || account.source == "microsoft" else { return nil }
    let validTo = toRecipients.filter { MailAddressParser.isValidEmail($0) }
    guard !validTo.isEmpty,
          !bodyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
          invalidRecipients.isEmpty else { return nil }
    savingDraft = true
    defer { savingDraft = false }
    let src = encodedSegment(account.source)
    let acc = encodedSegment(account.id)
    if let currentDraftID = draftID {
      let body = buildComposeBody(includeFolder: false, idempotencyKey: nil)
      let res = try await api.get("/api/v1/comms/mail/accounts/\(src)/\(acc)/drafts/\(encodedSegment(currentDraftID))", "PATCH", body)
      let fp = res["contentFingerprint"].text
      expectedFingerprint = fp
      draftSavedAt = Date()
      return (currentDraftID, fp)
    } else {
      let body = buildComposeBody(includeFolder: false, idempotencyKey: draftIdempotencyKey)
      let res = try await api.get("/api/v1/comms/mail/accounts/\(src)/\(acc)/drafts", "POST", body)
      let id = res.id
      let fp = res["contentFingerprint"].text
      if !id.isEmpty { draftID = id }
      if !fp.isEmpty { expectedFingerprint = fp }
      draftSavedAt = Date()
      return (id, fp)
    }
  }

  private func sendMail() async {
    commitAllPendingRecipients()
    guard let account = selectedAccount else { return }
    guard !toRecipients.isEmpty else {
      error = L("Add at least one recipient.")
      return
    }
    guard invalidRecipients.isEmpty else {
      error = L("Fix invalid email addresses before sending.")
      return
    }
    guard !bodyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      error = L("Write a message before sending.")
      return
    }

    autosaveTask?.cancel()
    sending = true
    error = nil
    defer { sending = false }

    let src = encodedSegment(account.source)
    let acc = encodedSegment(account.id)
    let sendPath = "/api/v1/comms/mail/accounts/\(src)/\(acc)/send"

    do {
      let res: ChatValue
      if account.source == "gmail" || account.source == "microsoft" {
        guard let saved = try await saveDraftIfEligible(account: account) else {
          error = L("Could not prepare draft for sending.")
          return
        }
        res = try await api.get(sendPath, "POST", [
          "draftId": saved.id,
          "expectedFingerprint": saved.fingerprint,
          "holdMs": 15_000,
        ])
      } else {
        let body = buildComposeBody(includeFolder: true, idempotencyKey: sendIdempotencyKey)
        var sendBody = body
        sendBody["holdMs"] = 15_000
        res = try await api.get(sendPath, "POST", sendBody)
      }

      let status = res["status"].text
      let actionID = res["actionId"].text
      if (status == "held" || status == "sending") && !actionID.isEmpty {
        let sendAfter = chatDate(res["sendAfter"].text) ?? Date().addingTimeInterval(15)
        let seconds = max(1, Int(ceil(sendAfter.timeIntervalSinceNow)))
        let held = HeldMailSend(actionID: actionID, sendAfter: sendAfter, secondsRemaining: seconds)
        heldSend = held
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        startUndoCountdown(for: held)
      } else {
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        NotificationCenter.default.post(name: .nessieMailDidMutate, object: nil, userInfo: ["origin": "compose"])
        onSent?()
        dismiss()
      }
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func startUndoCountdown(for held: HeldMailSend) {
    undoTimer?.cancel()
    confirmingSend = false
    undoTimer = Task {
      while !Task.isCancelled {
        let remaining = Int(ceil(held.sendAfter.timeIntervalSinceNow))
        if remaining <= 0 {
          confirmingSend = true
          await verifyHeldSendSettlement(held.actionID)
          return
        }
        if heldSend?.secondsRemaining != remaining {
          heldSend?.secondsRemaining = remaining
        }
        try? await Task.sleep(for: .milliseconds(400))
      }
    }
  }

  private func verifyHeldSendSettlement(_ actionID: String) async {
    let statusPath = "/api/v1/comms/mail/send-actions/\(encodedSegment(actionID))"
    for _ in 0..<15 {
      guard !Task.isCancelled else { return }
      if let res = try? await api.get(statusPath) {
        let state = res["state"].text
        if state == "sent" {
          heldSend = nil
          confirmingSend = false
          UINotificationFeedbackGenerator().notificationOccurred(.success)
          NotificationCenter.default.post(name: .nessieMailDidMutate, object: nil, userInfo: ["origin": "compose"])
          onSent?()
          dismiss()
          return
        }
        if state == "cancelled" || state == "draft" {
          heldSend = nil
          confirmingSend = false
          return
        }
        if state == "delivery_unknown" || state == "failed" {
          heldSend = nil
          confirmingSend = false
          UINotificationFeedbackGenerator().notificationOccurred(.error)
          self.error = L("Delivery failed")
          return
        }
      }
      try? await Task.sleep(for: .milliseconds(800))
    }
    heldSend = nil
    confirmingSend = false
    UINotificationFeedbackGenerator().notificationOccurred(.error)
    self.error = L("Delivery failed")
  }

  private func undoHeldSend(_ held: HeldMailSend) async {
    guard !undoing else { return }
    undoing = true
    undoTimer?.cancel()
    defer { undoing = false }
    do {
      _ = try await api.page("/api/v1/comms/mail/send-actions/\(encodedSegment(held.actionID))/undo", "POST", [:])
      heldSend = nil
      // Clear spent provider draft action & rotate idempotency keys so re-sending works cleanly.
      draftID = nil
      expectedFingerprint = nil
      draftIdempotencyKey = UUID().uuidString.lowercased()
      sendIdempotencyKey = UUID().uuidString.lowercased()
      UISelectionFeedbackGenerator().selectionChanged()
      error = nil
    } catch {
      self.error = error.localizedDescription
      startUndoCountdown(for: held)
    }
  }

  private func wrapSelection(_ marker: String) {
    bodyText += (bodyText.isEmpty || bodyText.hasSuffix(" ") || bodyText.hasSuffix("\n") ? "" : " ")
      + "\(marker)\(L("text"))\(marker)"
    scheduleAutosave()
  }

  private func appendLine(_ prefix: String) {
    if bodyText.isEmpty || bodyText.hasSuffix("\n") {
      bodyText += prefix
    } else {
      bodyText += "\n" + prefix
    }
    scheduleAutosave()
  }

  private func encodedSegment(_ value: String) -> String {
    ChatPath.encodedRouteSegment(value)
  }
}

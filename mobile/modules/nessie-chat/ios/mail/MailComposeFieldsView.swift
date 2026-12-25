import NessieUI
import PhotosUI
import SwiftUI

/// The email itself: who from and to, what it says, and what goes with it.
struct MailComposeFieldsView: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var model: MailComposeModel
  @Bindable var dictation: ChatDictation
  let open: (String) -> Void
  @StateObject private var contacts: MailContacts
  @State private var showsCopies = false
  @State private var choosingPhotos = false
  @State private var photos: [PhotosPickerItem] = []
  @State private var choosingFiles = false
  @State private var choosingDocument = false
  @State private var insert: ClientsMailInsert?

  init(model: MailComposeModel, dictation: ChatDictation, open: @escaping (String) -> Void) {
    self.model = model
    self.dictation = dictation
    self.open = open
    _contacts = StateObject(wrappedValue: MailContacts(api: model.api))
  }

  private var copies: Bool { showsCopies || !model.content.cc.all.isEmpty || !model.content.bcc.all.isEmpty }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: NessieSpace.s0) {
        from
        recipients("compose.to", $model.content.to)
        if copies {
          recipients("compose.cc", $model.content.cc)
          recipients("compose.bcc", $model.content.bcc)
        } else {
          NessieButton(L("Cc/Bcc"), variant: .plain, size: .compact) { showsCopies = true }.nessiePageMargin()
        }
        NessieInlineField(mailText("compose.subject"), text: $model.content.subject)
          .accessibilityIdentifier("nessie.native.mail.compose.subject")
        VStack(alignment: .leading, spacing: NessieSpace.s12) {
          notices
          tools
          files
          message
          media
          if let account = model.account {
            ClientsMailSignature(
              api: model.api,
              account: .object([
                "id": .string(account.id), "source": .string(account.source), "address": .string(account.address)
              ]),
              included: $model.content.signature, navigate: open)
              .id(account.key)
          }
          status
        }
        .padding(.vertical, NessieSpace.s12)
        .nessiePageMargin()
      }
    }
    .scrollDismissesKeyboard(.interactively)
    .disabled(model.busy)
    .task { await contacts.loadTeam() }
    .photosPicker(isPresented: $choosingPhotos, selection: $photos, maxSelectionCount: max(1, model.fileRoom))
    .onChange(of: photos) { _, chosen in
      guard !chosen.isEmpty else { return }
      model.attach(chosen)
      photos = []
    }
    .fileImporter(isPresented: $choosingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
      switch result {
      case .success(let urls): model.attach(urls)
      case .failure(let problem):
        if (problem as NSError).code != NSUserCancelledError { model.error = mailText("filesUnavailable") }
      }
    }
    .sheet(isPresented: $choosingDocument) {
      NessieDocumentPickerSheet(
        api: model.api, attached: Set(model.content.documents.map(\.id)), onAttachCopy: { model.attach($0) },
        onInsertLink: model.source != "mailbox" ? nil : { document in
          append("[\(ClientsMailMedia.label(document.title))](/documents/\(document.spaceID)/\(document.id))")
        })
        .environmentObject(palette)
    }
    .sheet(item: $insert) { kind in
      ClientsMailMedia(api: model.api, kind: kind) { append($0) }.environmentObject(palette)
    }
  }

  /// Pictures and links to documents need a formatted email.
  private func append(_ markdown: String) {
    model.content.setPlain(false)
    let message = model.content.message
    model.content.message = message.isEmpty ? markdown : message + "\n\n" + markdown
  }

  @ViewBuilder private var message: some View {
    if model.content.plain {
      NessieFormField(mailText("compose.message")) {
        NessieTextArea(mailText("compose.message"), text: $model.content.message, maxLines: 1000)
      }
    } else {
      ReachRichEditor(words: $model.content.message, title: mailText("compose.message"))
      ReachPictures(api: model.api, words: $model.content.message, editable: true)
    }
  }

  // MARK: Heading

  private var from: some View {
    NessieInlineField(mailText("compose.from")) {
      if model.canSwitchSender {
        NessieMenu(
          items: model.senders.map { sender in
            NessieMenuItem(
              id: sender.key, sender.fullLabel,
              selected: sender.key == model.account?.key
            ) { Task { await model.selectSender(sender.key) } }
          }
        ) {
          HStack(spacing: NessieSpace.s4) {
            Text(model.account?.address ?? "").nessieText(.body, .link)
            NessieIcon(.chevronDown, size: .sm)
          }
        }
      } else {
        Text(model.account?.address ?? "").nessieText(.body, .ink)
      }
    }
  }

  private func recipients(_ key: String, _ field: Binding<MailComposeContent.Recipients>) -> some View {
    MailRecipientsField(
      label: mailText(key), value: field, correspondents: model.correspondents,
      used: model.content.recipients, contacts: contacts)
  }

  // MARK: What the person must know

  @ViewBuilder private var notices: some View {
    if model.account?.canSend == false {
      NessieNotice(mailText("compose.cannotSend"), tone: .warning) {
        if let account = model.account {
          NessieLink(mailText("mail.openSettings")) { open(account.settingsPath) }
        }
      }
    }
    if model.draftConflict {
      NessieNotice(mailText("compose.draftConflict"), tone: .warning) {
        NessieLink(mailText("compose.newGmailDraft")) { model.startNewDraft() }
      }
    }
    if let error = model.error { NessieNotice(error, tone: .danger) }
    if model.storageError {
      NessieNotice(mailText("compose.draftNotKept"), tone: .danger) {
        NessieLink(L("Try again")) { model.persist() }
      }
    }
    if let error = dictation.error {
      NessieNotice(error, tone: .danger, onDismiss: { dictation.error = nil })
    }
  }

  @ViewBuilder private var status: some View {
    if model.savingDraft {
      Text(mailText("compose.savingDraft")).nessieText(.caption, .inkMuted)
    } else if model.savedAt != nil {
      Text(mailText("compose.draftSaved")).nessieText(.caption, .inkMuted)
    }
  }

  // MARK: Tools and files

  private var tools: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: NessieSpace.s8) {
        NessieMenu(items: [
          NessieMenuItem(L("Attach from Nessie Documents"), icon: .fileText) { choosingDocument = true },
          NessieMenuItem(L("Choose File"), icon: .folder) { choosingFiles = true },
          NessieMenuItem(L("Choose Photo"), icon: .image) { choosingPhotos = true }
        ]) { tool(L("Attach"), .paperclip) }
          .disabled(model.fileRoom <= 0)
        if model.source == "mailbox" {
          NessieMenu(items: ClientsMailInsert.allCases.map { kind in
            NessieMenuItem(id: kind.rawValue, kind.title) { insert = kind }
          }) { tool(mailText("media.insert"), .image) }
        }
        ChatDictationButton(dictation: dictation) { transcript in
          model.content.append(words: transcript)
        }
        NessieChip(mailText("compose.plain"), isSelected: model.content.plain) {
          model.content.setPlain(!model.content.plain)
        }
      }
    }
  }

  private func tool(_ title: String, _ icon: NessieIconName) -> some View {
    HStack(spacing: NessieSpace.s4) {
      NessieIcon(icon, size: .sm)
      Text(title).nessieText(.label, .ink)
    }
    .padding(.horizontal, NessieSpace.s12)
    .frame(minHeight: NessieSize.touchTarget)
    .background(palette.controlSurface, in: Capsule())
  }

  @ViewBuilder private var files: some View {
    ForEach(model.content.live) { file in
      NessieAttachmentPill(name: file.filename, detail: MailDateFormatting.byteCount(file.bytes), onRemove: {
        model.content.live.removeAll { $0.id == file.id }
      })
    }
    ForEach(model.content.uploads) { file in
      NessieAttachmentPill(name: file.filename, detail: MailDateFormatting.byteCount(file.bytes), onRemove: {
        model.content.uploads.removeAll { $0.id == file.id }
      })
    }
    ForEach(model.content.documents) { file in
      NessieAttachmentPill(name: file.title, icon: .fileText, onRemove: {
        model.content.documents.removeAll { $0.id == file.id }
      })
    }
    ForEach(model.content.forwarded) { file in
      NessieAttachmentPill(
        name: file.filename, detail: MailDateFormatting.byteCount(file.bytes), icon: .forwardMail,
        onRemove: { model.content.forwarded.removeAll { $0.id == file.id } })
    }
    ForEach(model.pendingFiles) { file in
      if let failed = file.failed {
        NessieNotice(failed, tone: .danger) {
          NessieLink(mailText("mail.tryAgain")) { model.retry(file) }
          NessieLink(mailText("remove"), destructive: true) { model.remove(file) }
        }
      } else {
        HStack(spacing: NessieSpace.s8) {
          NessieAttachmentPill(name: file.name, onRemove: { model.remove(file) })
          ProgressView()
        }
      }
    }
  }

  @ViewBuilder private var media: some View {
    ForEach(model.media.documents) { document in
      NessieNotice(document.refused ? document.note : document.title + "\n" + document.note,
        tone: document.refused ? .danger : .info)
    }
    ForEach(model.media.refusals, id: \.self) { NessieNotice($0, tone: .danger) }
    if model.media.blocked {
      Text(mailText("media.sendUnavailable")).nessieText(.footnote, .dangerText)
    } else if model.media.failed {
      NessieNotice(mailText("media.checkFailed"), tone: .warning) {
        NessieLink(mailText("mail.tryAgain")) { model.reviewMedia() }
      }
    } else if model.media.checking {
      Text(mailText("media.checking")).nessieText(.caption, .inkMuted)
    }
  }
}

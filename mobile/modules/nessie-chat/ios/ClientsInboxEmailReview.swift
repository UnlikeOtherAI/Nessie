import SwiftUI

/// The drafted email a person reads before it is sent, or put in Outbox with its subject.
struct ClientsInboxEmailReview: View {
  let api: ChatAPI
  let draft: ChatValue
  @Binding var message: String
  @Binding var files: [ChatDraftFile]
  @Binding var ready: Bool
  let media: InboxEmailMediaReview
  let account: ChatValue?
  let busy: Bool
  /// A send whose outcome is unknown: only the delivery check is offered.
  let checking: Bool
  let error: String
  let outboxAnchor: String
  let send: () -> Void
  let prepareOutbox: () -> Void
  let regenerate: () -> Void
  let discard: () -> Void
  let navigate: (String) -> Void
  let close: () -> Void
  @State private var confirmRegenerate = false

  var body: some View {
    NavigationStack {
      ThemedForm {
        LabeledContent(inboxText("newEmail.from"), value: draft["mailboxAddress"].text)
        LabeledContent(inboxText("mail.to"), value: draft["to"].items.map(\.text).joined(separator: ", "))
        LabeledContent(inboxText("newEmail.subject"), value: draft["subject"].text)
        ClientsInboxEmailEditor(api: api, message: $message, files: $files, ready: $ready, media: media)
          .disabled(checking)
        ForEach(["cc", "bcc"], id: \.self) { field in
          if !draft[field].items.isEmpty {
            LabeledContent(inboxText(field == "cc" ? "mail.cc" : "mail.bcc"), value: draft[field].items.map(\.text).joined(separator: ", "))
          }
        }
        if let account { ClientsInboxSignature(api: api, endpoint: account, navigate: navigate) }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
        Button(inboxText(checking ? "reader.checkDelivery" : "composer.send"), action: send)
          .disabled((message.isEmpty && files.isEmpty) || busy || (!checking && (!ready || !media.allowed(message))))
        if !checking && !outboxAnchor.isEmpty && files.isEmpty {
          Button(inboxText("outbox.followup.prepare"), action: prepareOutbox)
            .disabled(busy || message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        Button(inboxText("tickets.draftAgain")) { confirmRegenerate = true }.disabled(checking)
        Button(localizedText("compose.leaveDiscard", table: "ClientsMail"), role: .destructive, action: discard)
          .disabled(checking)
      }.disabled(busy).interactiveDismissDisabled(busy)
      .navigationTitle(inboxText("composer.emailDraft"))
      .alert(inboxText("tickets.replaceTitle"), isPresented: $confirmRegenerate) {
        Button(inboxText("tickets.cancel"), role: .cancel) {}
        Button(inboxText("tickets.replace"), action: regenerate)
      } message: { Text(inboxText("tickets.replaceBody")) }
      .toolbar { Button(inboxText("close"), action: close).disabled(busy) }
    }
  }
}

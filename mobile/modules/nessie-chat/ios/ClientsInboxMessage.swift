import QuickLook
import SwiftUI

struct ClientsInboxMessage: View {
  let api: ChatAPI
  let base: String
  let message: ChatValue
  let provider: String
  let translation: ChatValue
  @State private var translated = ""
  @State private var original = false
  @State private var error = ""
  @State private var fetching = false
  @State private var preview: URL?
  @State private var directory: URL?

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        let author = message["authorLabel"].text
        Text(author.isEmpty ? inboxText("messages." + message["kind"].text) : author).fontWeight(.semibold)
        if message["kind"].text == "note" { Label(inboxText("reader.internalNote"), systemImage: "lock").font(.caption) }
        Spacer()
        if let time = inboxDate(message["occurredAt"].text) { Text(time.formatted()).font(.caption) }
      }
      if message["deletedByCustomer"].yes { Text(inboxText("messages.unsent")).italic() }
      else {
        Text(!original && !translated.isEmpty ? translated : message["body"].text).textSelection(.enabled)
        if translation["available"].yes && !translation["targetLanguage"].text.isEmpty && !message["body"].text.isEmpty {
          Button(inboxText(translated.isEmpty ? "translation.translateMessage" :
            original ? "translation.showTranslation" : "translation.showOriginal")) {
            if translated.isEmpty { Task { await translate() } } else { original.toggle() }
          }.buttonStyle(.borderless).font(.caption).disabled(fetching)
        }
        ForEach(Array(message["attachments"].items.enumerated()), id: \.offset) { _, file in
          let name = file["name"].text
          let label = name.isEmpty ? inboxText("attachments." + file["kind"].text) : name
          if !file["downloadUrl"].text.isEmpty {
            Button { Task { await open(file) } } label: { Label(label, systemImage: "paperclip") }
              .buttonStyle(.borderless).disabled(fetching)
          } else {
            Label(label, systemImage: "paperclip")
            if file["fetch"].text == "failed" { Text(inboxText("attachments.failed")).font(.caption) }
          }
        }
      }
      if message["kind"].text == "outbound" {
        ClientsInboxReceipt(delivery: message, provider: provider, sent: message["occurredAt"].text)
        if message["deliveryState"].text == "failed" {
          let failure = message["deliveryErrorCode"].text
          if ["NEEDS_REAUTHORIZATION", "WINDOW_CLOSED", "RECIPIENT_UNAVAILABLE", "RATE_LIMITED", "PROVIDER_REJECTED"].contains(failure) {
            Text(inboxFormat("messages.deliveryError." + failure, ["provider": inboxText("providers." + provider)])).foregroundStyle(.red)
          }
          if provider == "sms", ["PREPAID_UNAVAILABLE", "BILLING_SMS_INSUFFICIENT_CREDITS"].contains(failure) {
            let unconfirmed = failure == "PREPAID_UNAVAILABLE"
            Text(inboxText(unconfirmed ? "billing.recovery.smsBillingNotSent" : "billing.recovery.smsCreditsNotSent"))
            ClientsInboxFunding(api: api, unconfirmed: unconfirmed)
          }
        }
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red).font(.caption) }
    }
    .task(id: [translation, message]) {
      translated = ""
      original = false
      guard translation["active"].yes, !message["deletedByCustomer"].yes, !message["body"].text.isEmpty else { return }
      let source = message["translationSource"]
      if message["kind"].text == "outbound", source != .null,
        inboxLanguage(source["sourceLanguage"].text) == inboxLanguage(translation["targetLanguage"].text) {
        translated = source["body"].text
      } else if message["kind"].text == "inbound" || source != .null { await translate() }
    }
    .quickLookPreview($preview)
    .onChange(of: preview) { _, newValue in if newValue == nil { clean() } }
    .onDisappear { clean() }
  }
  @MainActor private func translate() async {
    fetching = true
    defer { fetching = false }
    do {
      let result = try await api.get(base + "/messages/" + inboxSegment(message.id) + "/translation", "POST",
        ["targetLanguage": translation["targetLanguage"].text])
      try Task.checkCancellation()
      translated = result["body"].text
      error = ""
    } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
  }
  @MainActor private func open(_ file: ChatValue) async {
    fetching = true
    defer { fetching = false }
    do {
      let bytes = try await api.bytes(file["downloadUrl"].text)
      guard api.isActive else { return }
      clean()
      let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      directory = folder
      let name = (file["name"].text as NSString).lastPathComponent
      let url = folder.appendingPathComponent(["", ".", "..", "/"].contains(name) ? UUID().uuidString : name)
      try bytes.write(to: url, options: [.atomic, .completeFileProtection])
      preview = url
    } catch { self.error = error.localizedDescription }
  }
  private func clean() {
    if let directory { try? FileManager.default.removeItem(at: directory) }
    directory = nil
  }
}

struct ClientsInboxReceipt: View {
  let delivery: ChatValue
  let provider: String
  let sent: String
  var body: some View {
    let state = delivery["deliveryState"].text
    if !state.isEmpty {
      let read = delivery["readAt"].text
      let delivered = delivery["deliveredAt"].text
      if state == "sent" {
        let key = !read.isEmpty ? "reader.delivery.readAt" : !delivered.isEmpty ? "reader.delivery.deliveredAt" :
          provider == "email" ? "reader.delivery.sentNoReceipt" : "reader.delivery.sentAt"
        let date = inboxDate(!read.isEmpty ? read : !delivered.isEmpty ? delivered : sent)
        let time = date.map { $0.formatted(date: Calendar.current.isDateInToday($0) ? .omitted : .abbreviated, time: .shortened) } ?? ""
        Label(inboxFormat(key, ["time": time]), systemImage: read.isEmpty ? "checkmark" : "eye").font(.caption)
      } else {
        Label(inboxText("reader.delivery." + state), systemImage: ["pending", "dispatching"].contains(state) ? "clock" : "exclamationmark.circle").font(.caption)
      }
    }
  }
}

func inboxLanguage(_ tag: String) -> String { tag.split(separator: "-").first?.lowercased() ?? "" }

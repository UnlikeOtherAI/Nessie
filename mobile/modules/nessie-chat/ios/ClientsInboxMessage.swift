import NessieUI
import SwiftUI

struct ClientsInboxMessage: View {
  let api: ChatAPI
  let base: String
  let message: ChatValue
  let provider: String
  let translation: ChatValue
  var customer = ""
  var navigate: ((String) -> Void)?
  var retryFiles: (() -> Void)?
  @State private var translated = ChatValue.null
  @State private var original = false
  @State private var failed = false
  @State private var fetching = false

  private var kind: String { message["kind"].text }
  private var target: String { translation["targetLanguage"].text }
  /// What the team wrote before it was translated for the customer, when the team reads that language.
  private var retained: ChatValue {
    let source = message["translationSource"]
    guard kind == "outbound", translation["active"].yes, !target.isEmpty, source != .null,
      inboxLanguage(source["sourceLanguage"].text) == inboxLanguage(target) else { return .null }
    return source
  }
  private var automatic: Bool {
    let source = message["translationSource"]
    return translation["active"].yes && !target.isEmpty && !message["body"].text.isEmpty
      && !message["deletedByCustomer"].yes && (kind == "inbound"
        || kind == "outbound" && source != .null
          && inboxLanguage(source["sourceLanguage"].text) != inboxLanguage(target))
  }
  private var shownTranslation: String {
    if original { return "" }
    if translated != .null && translated["targetLanguage"].text == target { return translated["body"].text }
    return retained["body"].text
  }
  private var author: String {
    if message["authorKind"].text == "provider" {
      return inboxFormat("messages.sentFrom", ["provider": inboxText("providers." + provider)])
    }
    let label = message["authorLabel"].text
    if !label.isEmpty { return label }
    return kind == "inbound" ? inboxCustomerName(customer, provider: provider) : inboxText("messages.unknownAuthor")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(author).fontWeight(.semibold)
        if message["authorKind"].text == "agent" { NessiePill(inboxText("messages.agent")) }
        if kind == "note" { Label(inboxText("reader.internalNote"), systemImage: "lock").font(.caption) }
        Spacer()
        if let time = inboxDate(message["occurredAt"].text) { Text(time.formatted()).font(.caption) }
      }
      if message["deletedByCustomer"].yes { Text(inboxText("messages.unsent")).italic() }
      else {
        content
        ClientsInboxFiles(api: api, files: message["attachments"].items, provider: provider, retry: retryFiles)
      }
      if kind == "inbound" && message["replyDisposition"].text == "no_reply_needed" {
        Text(inboxText("reader.noReplyNeeded")).font(.caption).foregroundStyle(.secondary)
      }
      if kind == "outbound" { delivery }
    }
    .task(id: [translation, message]) {
      translated = .null
      original = false
      failed = false
      if automatic { await translate() }
    }
  }

  @ViewBuilder private var content: some View {
    let body = message["body"].text
    let shown = shownTranslation
    let displayed = shown.isEmpty ? body : shown
    if body.isEmpty { EmptyView() }
    else if provider == "email" && CommsEmailBody.isHTML(displayed) {
      ClientsInboxEmailBody(identity: message.id, html: displayed, alwaysLoad: kind == "outbound")
    } else { Text(displayed).textSelection(.enabled) }
    let language = !shown.isEmpty && translated != .null ? translated["sourceLanguage"].text
      : retained["targetLanguage"].text
    let alternate = provider == "email" ? CommsEmailBody.plain(body) : body
    if !shown.isEmpty && !language.isEmpty && shown.trimmingCharacters(in: .whitespacesAndNewlines)
      != body.trimmingCharacters(in: .whitespacesAndNewlines) {
      VStack(alignment: .leading, spacing: 2) {
        Text(inboxFormat(kind == "outbound" ? "translation.sentToClientIn" : "translation.customerWroteIn",
          ["language": inboxLanguageName(language)])).font(.caption.weight(.semibold))
        Text(alternate).font(.subheadline).textSelection(.enabled)
      }.foregroundStyle(.secondary)
    }
    if fetching { Text(inboxText("translation.translating")).font(.caption).foregroundStyle(.secondary) }
    if failed { Text(inboxText("translation.translateFailed")).font(.caption).foregroundStyle(.red) }
    if translation["available"].yes && !target.isEmpty && !body.isEmpty {
      let known = translated != .null || retained != .null
      Button(inboxText(!known ? "translation.translateMessage"
        : shown.isEmpty ? "translation.showTranslation" : "translation.showOriginal")) {
        if known { original.toggle() } else { Task { await translate() } }
      }.buttonStyle(.borderless).font(.caption).disabled(fetching)
    }
  }

  @ViewBuilder private var delivery: some View {
    ClientsInboxReceipt(delivery: message, provider: provider, sent: message["occurredAt"].text)
    if message["deliveryState"].text == "failed" {
      let failure = message["deliveryErrorCode"].text
      if ["NEEDS_REAUTHORIZATION", "WINDOW_CLOSED", "RECIPIENT_UNAVAILABLE", "RATE_LIMITED", "PROVIDER_REJECTED"]
        .contains(failure) {
        Text(inboxFormat("messages.deliveryError." + failure, ["provider": inboxText("providers." + provider)]))
          .foregroundStyle(.red)
      }
      if provider == "sms", ["PREPAID_UNAVAILABLE", "BILLING_SMS_INSUFFICIENT_CREDITS"].contains(failure) {
        let unconfirmed = failure == "PREPAID_UNAVAILABLE"
        Text(inboxText(unconfirmed ? "billing.recovery.smsBillingNotSent" : "billing.recovery.smsCreditsNotSent"))
        ClientsInboxFunding(api: api, unconfirmed: unconfirmed)
      }
    }
    let item = message["outboxItemId"].text
    if !item.isEmpty, let navigate {
      Button(inboxText("followup.openSent")) { navigate("/comms/outbox/" + inboxSegment(item) + "?view=sent") }
        .buttonStyle(.borderless).font(.caption)
    }
  }

  @MainActor private func translate() async {
    fetching = true
    defer { fetching = false }
    failed = false
    do {
      let result = try await api.get(base + "/messages/" + inboxSegment(message.id) + "/translation", "POST",
        ["targetLanguage": target])
      try Task.checkCancellation()
      translated = result
      original = false
    } catch { if !Task.isCancelled { failed = true } }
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

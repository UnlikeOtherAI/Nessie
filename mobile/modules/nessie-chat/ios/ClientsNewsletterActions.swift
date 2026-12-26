import SwiftUI

struct NewsletterCampaignAction: View {
  @ObservedObject var store: NewsletterStore
  let action: NewsletterAction
  let listName: String
  var source: ChatValue? = nil
  private var campaign: ChatValue { source ?? store.item }
  private var base: String { newsletterAPI + "/campaigns/" + campaign.id }
  @Environment(\.dismiss) private var dismiss
  @State private var value = ""
  @State private var date = Date().addingTimeInterval(86_400)
  @State private var unopened = false
  @State private var newPeople = false
  @State private var audience: ChatValue = .null
  @State private var authorization: ChatValue = .null
  /// Why the reading of the list or the state of the campaign failed.
  @State private var error = ""
  /// Why the last confirmation was refused. It stays on screen while everything is read again.
  @State private var refusal = ""
  @State private var changed = false
  @State private var busy = false
  @State private var attempt = 0
  @State private var statusVerified = false
  @State private var statusUnavailable = false
  private var resolving: Bool { action == .send || action == .schedule }
  private var delivers: Bool { resolving || action == .resume }
  private var ready: Bool {
    guard !delivers || statusVerified else { return false }
    switch action {
    case .send, .schedule: return audience["state"].text == "ready" && audience["recipients"].count > 0 && (action == .send || date > Date())
    case .resume: return authorization["status"].text == "required" && authorization["pendingRecipients"].count > 0
      && !authorization["deliveryInProgress"].yes && campaign["sender"] != .null
    case .resend: return (unopened || newPeople) && !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && value.count <= 200
    case .duplicate: return !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && value.count <= 120
    }
  }
  var body: some View {
    NavigationStack {
      ThemedForm {
        if changed { Text(newsletterText("audience.changed")) }
        if !refusal.isEmpty { Text(refusal).foregroundStyle(.red) }
        if delivers && !statusVerified {
          if statusUnavailable {
            Text(newsletterText("native.statusUnknown"))
            Button(newsletterText("native.checkStatus")) { attempt += 1 }
          } else {
            if action == .resume { Text(newsletterText("resume.checking")) }
            ProgressView()
          }
        } else {
          content
        }
        if !error.isEmpty {
          Text(error).foregroundStyle(.red)
          if resolving && statusVerified { Button(newsletterText("actions.retry")) { attempt += 1 } }
        }
        if !delivers || statusVerified {
          Button(newsletterText(action == .resend ? "resend.keepDraft" : action.rawValue + ".confirm",
            ["count": audience["recipients"].count.formatted()])) { submit() }.disabled(!ready)
        }
      }.disabled(busy).interactiveDismissDisabled(busy)
      .navigationTitle(newsletterText(action.rawValue + ".title"))
      .toolbar { Button(newsletterText("actions.cancel")) { dismiss() }.disabled(busy) }
      .onAppear {
        value = action == .duplicate
          ? String(newsletterText("duplicate.defaultName", ["name": campaign.label]).prefix(120))
          : newsletterText("resend.subjectPrefill", ["subject": campaign["subject"].text])
      }
      .task(id: attempt) { await read() }
    }
  }

  @ViewBuilder private var content: some View {
    switch action {
    case .send, .schedule: review
    case .resume:
      Text(newsletterText("resume.confirmation", ["count": authorization["pendingRecipients"].count.formatted()]))
      LabeledContent(newsletterText("resume.email"), value: campaign["subject"].text)
      LabeledContent(newsletterText("resume.sender"), value: campaign["sender"]["address"].text.isEmpty
        ? newsletterText("resume.senderUnavailable") : campaign["sender"]["address"].text)
      Text(newsletterText("resume.history"))
      if authorization["deliveryInProgress"].yes { Text(newsletterText("resume.finishing")) }
    case .resend: resendChoices
    case .duplicate:
      Text(newsletterText("duplicate.lead"))
      TextField(newsletterText("new.name"), text: $value)
    }
  }

  @ViewBuilder private var review: some View {
    let isResend = campaign["resend"] != .null
    let count = audience["recipients"].count
    NewsletterAudienceLines(audience: audience, resend: isResend)
    if audience["state"].text == "ready" && count > 0 {
      if action == .send {
        Text(newsletterText(isResend ? "send.bodyResend" : "send.body",
          ["subject": campaign["subject"].text, "list": listName, "count": count.formatted()]))
        Text(newsletterText("send.irreversible"))
      } else {
        DatePicker(newsletterText("schedule.when"), selection: $date, in: Date()...)
        Text(newsletterText("schedule.help", ["zone": TimeZone.current.identifier]))
          .font(.footnote).foregroundStyle(.secondary)
        if date <= Date() {
          Text(newsletterText("schedule.past")).foregroundStyle(.red)
        } else {
          Text(newsletterText(isResend ? "schedule.summaryResend" : "schedule.summary",
            ["list": listName, "count": count.formatted(),
             "when": date.formatted(date: .abbreviated, time: .shortened)]))
        }
        Text(newsletterText("schedule.fixedNow"))
      }
    }
  }

  @ViewBuilder private var resendChoices: some View {
    Text(newsletterText("resend.lead"))
    let count = store.records["report"]?["resendAudience"] ?? .null
    Toggle(newsletterText("resend.newPeople", ["count": count["newPeople"].count.formatted(), "list": listName]),
      isOn: $newPeople).disabled(count["newPeople"].count < 1)
    Toggle(newsletterText("resend.unopened", ["count": count["unopened"].count.formatted()]),
      isOn: $unopened).disabled(count["unopened"].count < 1)
    TextField(newsletterText("resend.subject"), text: $value)
  }

  /// Reads where the campaign stands, then, for a send, the whole list however long it is.
  private func read() async {
    guard delivers else { return }
    audience = .null
    error = ""
    guard await checkStatus(), resolving else { return }
    var restart = true
    do {
      repeat {
        try Task.checkCancellation()
        let result = try await store.api.get(base + "/audience", "POST", restart ? ["restart": true] : [:])
        try Task.checkCancellation()
        audience = result
        restart = false
      } while audience["state"].text == "resolving"
      if audience["state"].text != "ready" { error = newsletterText("audience.failed") }
    } catch {
      if !Task.isCancelled { self.error = newsletterRefusal(error, newsletterText("audience.failed")) }
    }
  }

  /// A missing reply might follow a committed send. Only these GETs can unlock a new confirmation.
  private func checkStatus() async -> Bool {
    statusVerified = false
    statusUnavailable = false
    do {
      let latest = try await store.api.get(base)
      try Task.checkCancellation()
      guard latest.id == campaign.id else { throw ChatFailure(message: newsletterText("native.statusUnknown")) }
      let status = latest["status"].text
      guard ["draft","scheduled","sending","sent"].contains(status) else {
        throw ChatFailure(message: newsletterText("native.statusUnknown"))
      }
      if action == .resume && status == "sending" {
        let auth = try await store.api.get(base + "/send-authorization")
        try Task.checkCancellation()
        guard ["active","required"].contains(auth["status"].text) else {
          throw ChatFailure(message: newsletterText("resume.unavailable"))
        }
        authorization = auth
        store.records["authorization"] = auth
      }
      store.records["item"] = latest
      if resolving ? status != "draft" : (status != "sending" || authorization["status"].text == "active") {
        dismiss()
        await store.refresh()
        return false
      }
      statusVerified = true
      return true
    } catch {
      if !Task.isCancelled { statusUnavailable = true }
      return false
    }
  }
  private func submit() {
    guard !busy && ready else { return }
    busy = true
    refusal = ""
    changed = false
    Task {
      defer { busy = false }
      do {
        var input: [String: Any] = [:]
        switch action {
        case .send, .schedule:
          input["language"] = newsletterText("native.languageCode")
          if action == .schedule { input["at"] = ISO8601DateFormatter().string(from: date) }
        case .duplicate: input["name"] = value
        case .resend: input = ["unopened":unopened, "newPeople":newPeople, "subject":value]
        case .resume:
          input = ["expectedEpochId":authorization["epochId"].newsletterJSON, "contentRevision":authorization["contentRevision"].count,
                   "senderAddress":campaign["sender"]["address"].text, "senderConnectionId":campaign["sender"]["connectionId"].text]
        }
        var result = try await store.api.get(base + "/" + action.rawValue, "POST", input)
        while action == .resume && !result["complete"].yes {
          guard UUID(uuidString: result["reviewId"].text) != nil else { throw ChatFailure(message: newsletterText("resume.failed")) }
          input["reviewId"] = result["reviewId"].text
          result = try await store.api.get(base + "/resume", "POST", input)
        }
        dismiss()
        if action == .resend || action == .duplicate { store.openItem(result.id) }
        else { await store.refresh() }
      } catch {
        refuse(error)
      }
    }
  }
  /// Says why, then reads everything again so the next confirmation is about what is true now.
  private func refuse(_ error: Error) {
    let failure = error as? ChatFailure
    if failure?.code == "NEWSLETTER_AUDIENCE_NOT_READY" {
      changed = true
    } else if delivers && failure?.refusedDefinitively != true {
      // No answer: it may have gone. The re-read below closes the sheet if it did.
      refusal = newsletterText("native.statusUnknown")
    } else if action == .resume {
      let expired = failure?.details["resumeReviewExpired"].yes == true
      refusal = newsletterText(expired ? "resume.expired" : "resume.failed")
    } else {
      let otherwise = action == .resend ? "resend.failed" : action == .duplicate ? "duplicate.failed"
        : action == .schedule ? "schedule.failed" : "send.failed"
      refusal = newsletterRefusal(error, newsletterText(otherwise))
    }
    if delivers {
      audience = .null
      statusVerified = false
      attempt += 1
    }
  }
}

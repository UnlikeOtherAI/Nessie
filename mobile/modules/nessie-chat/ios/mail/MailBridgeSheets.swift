import NessieUI
import SwiftUI

/// Makes a project ticket from the conversation. Only projects the person may write to are offered.
struct MailTicketSheet: View {
  let source: MailBridgeSource
  let hasAttachments: Bool
  let made: (MailBridgeResult) -> Void
  @State private var projects: [NessieOption<String>]?
  @State private var failure: String?
  @State private var attempt = 0
  @State private var project: String?
  @State private var title: String
  @State private var description: String
  @State private var includesFiles: Bool

  init(
    source: MailBridgeSource, subject: String, snippet: String, hasAttachments: Bool,
    made: @escaping (MailBridgeResult) -> Void
  ) {
    self.source = source
    self.hasAttachments = hasAttachments
    self.made = made
    _title = State(initialValue: subject)
    _description = State(initialValue: snippet)
    _includesFiles = State(initialValue: hasAttachments)
  }

  private var name: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }

  private var words: MailBridgeWords {
    MailBridgeWords(
      title: mailText("bridges.createTicket"), submit: L("Create"), confirmCode: "CONFIRM_SHARED_PROJECT_REQUIRED",
      confirmTitle: mailText("bridges.confirmSharedTitle"), confirmBody: mailText("bridges.confirmSharedProjectBody"),
      confirmAction: mailText("bridges.confirmSharedAction"), failure: mailText("bridges.createTicketFailed"),
      refusals: [
        "PROJECT_NOT_FOUND": mailText("bridges.noWritableProjects"),
        "ATTACHMENTS_TOO_LARGE": mailText("filesTooLarge")
      ])
  }

  var body: some View {
    MailBridgeForm(words: words, ready: project != nil && !name.isEmpty, send: create, made: made) {
      MailBridgeChoice(
        label: mailText("bridges.selectProject"), selection: $project, options: projects, failure: failure,
        empty: mailText("bridges.noWritableProjects")
      ) { attempt += 1 }
      NessieFormField(mailText("bridges.ticketTitle"), isRequired: true) {
        NessieTextField(mailText("bridges.ticketTitle"), text: $title)
      }
      .nessiePageMargin()
      NessieFormField(mailText("bridges.ticketDescription")) {
        NessieTextArea(mailText("bridges.ticketDescription"), text: $description)
      }
      .nessiePageMargin()
      if hasAttachments { NessieSwitchRow(mailText("bridges.includeAttachments"), isOn: $includesFiles) }
    }
    .task(id: attempt) {
      failure = nil
      do {
        let found = try await source.api.get("/api/v1/tasks/projects").items
          .filter { $0["archivedAt"].text.isEmpty && $0["viewerCanWrite"] != .flag(false) }
        projects = found.map { NessieOption($0.id, $0.label) }
        if !found.contains(where: { $0.id == project }) { project = found.first?.id }
      } catch { if !Task.isCancelled { failure = mailText("bridges.projectsError") } }
    }
  }

  private func create(_ confirmed: Bool) async throws -> MailBridgeResult {
    var fields: [String: Any] = [
      "projectId": project ?? "", "title": String(name.prefix(300)),
      "includeAttachments": hasAttachments && includesFiles
    ]
    let details = description.trimmingCharacters(in: .whitespacesAndNewlines)
    if !details.isEmpty { fields["description"] = String(details.prefix(20_000)) }
    if confirmed { fields["confirmSharedProject"] = true }
    let ticket = try await source.post("create-ticket", fields)
    let place = ticket["projectId"].text.isEmpty ? project ?? "" : ticket["projectId"].text
    return MailBridgeResult(
      mailText("bridges.ticketCreatedTitle"), ticket["title"].text, action: mailText("bridges.openProject"),
      path: "/projects/" + ChatPath.encodedRouteSegment(place))
  }
}

/// Sends one PDF or picture of a message to Finance.
struct MailFinanceSheet: View {
  let source: MailBridgeSource
  let message: MailMessageItem
  let made: (MailBridgeResult) -> Void
  @State private var file: Int?
  @State private var amount = ""
  @State private var note = ""

  init(
    source: MailBridgeSource, message: MailMessageItem, file: Int, made: @escaping (MailBridgeResult) -> Void
  ) {
    self.source = source
    self.message = message
    self.made = made
    _file = State(initialValue: file)
  }

  private var words: MailBridgeWords {
    MailBridgeWords(
      title: mailText("bridges.sendToFinance"), submit: L("Send"), confirmCode: "CONFIRM_SHARED_FINANCE_REQUIRED",
      confirmTitle: mailText("bridges.confirmSharedTitle"), confirmBody: mailText("bridges.confirmSharedFinanceBody"),
      confirmAction: mailText("bridges.confirmSharedAction"), failure: mailText("bridges.sendToFinanceFailed"),
      refusals: [
        "FINANCE_AMOUNT_REQUIRED": mailText("bridges.financeAmountRequired"),
        "FINANCE_ATTACHMENT_TOO_LARGE": mailText("bridges.financeFileTooLarge"),
        "FINANCE_UNSUPPORTED_ATTACHMENT": mailText("bridges.financeUnsupportedType")
      ])
  }

  private var sum: String { amount.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    MailBridgeForm(words: words, ready: file != nil && !sum.isEmpty, send: send, made: made) {
      NessieFormField(mailText("bridges.selectAttachment")) {
        NessieSelect(
          mailText("bridges.selectAttachment"), selection: $file,
          options: message.attachments.filter(\.isFinanceEligible).map {
            NessieOption($0.index, $0.filename, detail: MailDateFormatting.byteCount($0.sizeBytes))
          })
      }
      .nessiePageMargin()
      NessieFormField(mailText("bridges.amount"), isRequired: true) {
        NessieTextField(mailText("bridges.amountPlaceholder"), text: $amount).keyboardType(.decimalPad)
      }
      .nessiePageMargin()
      NessieFormField(mailText("bridges.note")) {
        NessieTextArea(mailText("bridges.notePlaceholder"), text: $note)
      }
      .nessiePageMargin()
    }
  }

  private func send(_ confirmed: Bool) async throws -> MailBridgeResult {
    var fields: [String: Any] = [
      "messageId": message.id, "attachmentIndex": file ?? 0, "amount": String(sum.replacingOccurrences(of: ",", with: ".").prefix(40))
    ]
    let remark = note.trimmingCharacters(in: .whitespacesAndNewlines)
    if !remark.isEmpty { fields["note"] = String(remark.prefix(1000)) }
    if confirmed { fields["confirmSharedFinance"] = true }
    let receipt = try await source.post("send-to-finance", fields)
    return MailBridgeResult(
      mailText("bridges.sentToFinanceTitle"), message.attachments.first { $0.index == file }?.filename ?? "",
      action: mailText("bridges.openFinance"), path: receipt["path"].text)
  }
}

/// Posts the email to a channel the person may write in.
struct MailShareSheet: View {
  let source: MailBridgeSource
  let subject: String
  let made: (MailBridgeResult) -> Void
  @State private var channels: [NessieOption<String>]?
  @State private var failure: String?
  @State private var attempt = 0
  @State private var channel: String?
  @State private var note = ""
  @State private var includesExcerpt = true

  private var words: MailBridgeWords {
    MailBridgeWords(
      title: mailText("bridges.shareInChannel"), submit: L("Share"), confirmCode: "CONFIRM_SHARED_CHANNEL_REQUIRED",
      confirmTitle: mailText("bridges.confirmSharedTitle"), confirmBody: mailText("bridges.confirmSharedChannelBody"),
      confirmAction: mailText("bridges.confirmSharedAction"), failure: mailText("bridges.shareInChannelFailed"))
  }

  var body: some View {
    MailBridgeForm(words: words, ready: channel != nil, send: share, made: made) {
      MailBridgeChoice(
        label: mailText("bridges.selectChannel"), selection: $channel, options: channels, failure: failure,
        empty: L("There are no channels yet.")
      ) { attempt += 1 }
      NessieFormField(mailText("bridges.note")) {
        NessieTextArea(mailText("bridges.notePlaceholder"), text: $note)
      }
      .nessiePageMargin()
      NessieSwitchRow(mailText("bridges.includeExcerpt"), isOn: $includesExcerpt)
    }
    .task(id: attempt) {
      failure = nil
      do {
        let found = try await source.api.get("/api/v1/messaging/channels").items
          .filter { $0["viewerCanPost"] != .flag(false) && $0["systemChannelType"].text != "client_channel" }
        channels = found.map { NessieOption($0.id, $0["type"].text == "dm" ? $0.label : "#" + $0.label) }
        if !found.contains(where: { $0.id == channel }) { channel = found.first?.id }
      } catch { if !Task.isCancelled { failure = mailText("bridges.channelsError") } }
    }
  }

  private func share(_ confirmed: Bool) async throws -> MailBridgeResult {
    var fields: [String: Any] = ["channelId": channel ?? "", "includeExcerpt": includesExcerpt]
    let remark = note.trimmingCharacters(in: .whitespacesAndNewlines)
    if !remark.isEmpty { fields["note"] = String(remark.prefix(2000)) }
    if confirmed { fields["confirmSharedChannel"] = true }
    let post = try await source.post("share-channel", fields)
    return MailBridgeResult(
      mailText("bridges.sharedInChannelTitle"), subject, action: mailText("bridges.openChannel"),
      path: post["path"].text)
  }
}

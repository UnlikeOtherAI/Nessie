import NessieUI
import SwiftUI

/// Editing a mailbox sends only what changed: an untouched field is kept, an empty password too.
struct MailboxEditForm: View {
  let session: AdminSession
  let connectionID: String
  let onClose: () -> Void

  @State private var stored: ChatValue?
  @State private var values = ConnectMailboxForm()
  @State private var loadFailed = false
  @State private var failure: String?
  @State private var saving = false
  @State private var turn = 0

  private var path: String { "/api/v1/comms/mailbox-connections/\(adminSegment(connectionID))" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      LoadStandIn()
      if loadFailed {
        NessieErrorState(adminText("mailConnections.edit.loadFailed"), layout: .inline) { turn += 1 }
      } else if let stored {
        form(stored)
      } else {
        NessieSpinner()
      }
    }
    .task(id: turn) { await load() }
  }

  private func load() async {
    loadFailed = false
    do {
      let answer = try await session.get(path)
      if Task.isCancelled { return }
      values.label = answer["label"].text
      values.username = answer["username"].text
      values.imapHost = answer["imapHost"].text
      values.imapPort = String(answer["imapPort"].count)
      values.imapSecurity = answer["imapSecurity"].text
      values.smtpHost = answer["smtpHost"].text
      values.smtpPort = String(answer["smtpPort"].count)
      values.smtpSecurity = answer["smtpSecurity"].text
      stored = answer
    } catch is CancellationError {
      return
    } catch {
      loadFailed = true
    }
  }

  private func lockNote(_ connection: ChatValue) -> String? {
    let servers = connection["canChangeServers"].yes
    if connection["clientsOnly"].yes {
      return servers
        ? adminText("mailConnections.edit.usernameFixed")
        : adminText("mailConnections.edit.providerServers")
    }
    return servers && connection["canChangeUsername"].yes
      ? nil : adminText("mailConnections.edit.serversLocked")
  }

  @ViewBuilder private func form(_ connection: ChatValue) -> some View {
    let locked = !connection["canChangeServers"].yes
    NessieSection {
      NessieListRow(
        connection["address"].text, subtitle: adminText("mailConnections.edit.help"), subtitleLines: 8)
    }
    if let note = lockNote(connection) { NessieNotice(note).nessiePageMargin() }
    NessieFormField(adminText("mailConnections.setup.nameConnection")) {
      NessieTextField("", text: $values.label)
    }
    .nessiePageMargin()
    MailServerFields(
      leg: "imap", host: $values.imapHost, port: $values.imapPort, security: $values.imapSecurity,
      disabled: locked, automatic: false)
    MailServerFields(
      leg: "smtp", host: $values.smtpHost, port: $values.smtpPort, security: $values.smtpSecurity,
      disabled: locked, automatic: false)
    NessieFormField(adminText("mailConnections.setup.username")) {
      NessieTextField("", text: $values.username)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .disabled(!connection["canChangeUsername"].yes)
    }
    .nessiePageMargin()
    NessieFormField(
      adminText("mailConnections.setup.password"), help: adminText("mailConnections.edit.encryptedOnly")
    ) {
      NessieTextField(
        adminText("mailConnections.edit.passwordKeep"), text: $values.password, isSecure: true)
    }
    .nessiePageMargin()
    AppsFailure(message: failure)
    AppsAction(
      title: saving ? adminText("common.saving") : adminText("common.save"), variant: .primary,
      disabled: saving
    ) {
      save(connection)
    }
  }

  private func port(_ value: String) -> Int? {
    guard let number = Int(value.trimmingCharacters(in: .whitespaces)), number > 0, number <= 65_535
    else { return nil }
    return number
  }

  private func moved(_ typed: String, from current: String) -> Bool {
    typed.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() != current.lowercased()
  }

  /// An emptied server, or a port that is not one; a port may be empty only beside a server that moved.
  private func problem(_ connection: ChatValue) -> String? {
    let imap = values.imapHost.trimmingCharacters(in: .whitespaces)
    let smtp = values.smtpHost.trimmingCharacters(in: .whitespaces)
    if imap.isEmpty || smtp.isEmpty { return adminText("mailConnections.edit.serverRequired") }
    let legs = [
      (moved(imap, from: connection["imapHost"].text), values.imapPort),
      (moved(smtp, from: connection["smtpHost"].text), values.smtpPort),
    ]
    let broken = legs.contains { leg in
      leg.1.trimmingCharacters(in: .whitespaces).isEmpty ? !leg.0 : port(leg.1) == nil
    }
    return broken ? adminText("mailConnections.edit.invalidPort") : nil
  }

  private func changes(_ connection: ChatValue) -> [String: Any] {
    var body: [String: Any] = [:]
    let address = connection["address"].text
    let label = values.label.trimmingCharacters(in: .whitespacesAndNewlines)
    let username = values.username.trimmingCharacters(in: .whitespacesAndNewlines)
    let nextLabel = label.isEmpty ? address : label
    let nextUsername = username.isEmpty ? address : username
    if nextLabel != connection["label"].text { body["label"] = nextLabel }
    if nextUsername != connection["username"].text { body["username"] = nextUsername }
    if !values.password.isEmpty { body["password"] = values.password }
    let legs = [
      ("imap", values.imapHost, values.imapPort, values.imapSecurity),
      ("smtp", values.smtpHost, values.smtpPort, values.smtpSecurity),
    ]
    for (leg, typedHost, typedPort, security) in legs {
      let host = typedHost.trimmingCharacters(in: .whitespacesAndNewlines)
      if !host.isEmpty && moved(host, from: connection["\(leg)Host"].text) { body["\(leg)Host"] = host }
      if let number = port(typedPort), number != connection["\(leg)Port"].count {
        body["\(leg)Port"] = number
      }
      if !security.isEmpty && security != connection["\(leg)Security"].text {
        body["\(leg)Security"] = security
      }
    }
    return body
  }

  private func save(_ connection: ChatValue) {
    if let problem = problem(connection) {
      failure = problem
      return
    }
    let body = changes(connection)
    if body.isEmpty { return onClose() }
    if body["password"] == nil && (body["imapHost"] != nil || body["smtpHost"] != nil) {
      failure = adminText("mailConnections.edit.passwordForServer")
      return
    }
    failure = nil
    saving = true
    Task {
      do {
        try await session.patch(path, body)
        values.password = ""
        onClose()
      } catch {
        failure = refusal(error, connection)
      }
      saving = false
    }
  }

  private func refusal(_ error: Error, _ connection: ChatValue) -> String {
    let code = ConnectMailboxRules.errorCode(error)
    switch code {
    case "PASSWORD_REQUIRED": return adminText("mailConnections.edit.passwordRequired")
    case "RATE_LIMITED": return adminText("mailConnections.edit.tooManyChecks")
    case "NOT_PERMITTED": return lockNote(connection) ?? adminText("mailConnections.edit.failed")
    case "CONNECTION_NOT_FOUND": return adminText("mailConnections.edit.changedMeanwhile")
    default: break
    }
    if let diagnosis = ConnectMailboxRules.diagnosis(error), let message = refusal(diagnosis) {
      return message
    }
    switch code {
    case "CREDENTIAL_REJECTED": return adminText("mailConnections.edit.credentialsRejected")
    case "INVALID_CERTIFICATE": return adminText("mailConnections.setup.secureConnectionFailed")
    case "SERVER_UNAVAILABLE": return adminText("mailConnections.edit.serversFailed")
    default: return adminText("mailConnections.edit.failed")
    }
  }

  /// Two servers are on the form, so the sentence names the one that refused.
  private func refusal(_ diagnosis: ChatValue) -> String? {
    if ConnectMailboxRules.rejectedCredential(diagnosis) {
      return adminText("mailConnections.edit.credentialsRejected")
    }
    let imap = diagnosis["imap"]
    let smtp = diagnosis["smtp"]
    if imap["failure"].text == "insecure" || smtp["failure"].text == "insecure" {
      return adminText("mailConnections.setup.secureConnectionFailed")
    }
    if !imap["ok"].yes && !smtp["ok"].yes { return adminText("mailConnections.edit.serversFailed") }
    if !imap["ok"].yes { return adminText("mailConnections.edit.incomingFailed") }
    if !smtp["ok"].yes { return adminText("mailConnections.edit.outgoingFailed") }
    return nil
  }
}

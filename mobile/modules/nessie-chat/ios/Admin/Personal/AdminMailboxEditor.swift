import NessieUI
import SwiftUI

private let adminMailboxEditPath = "/api/v1/comms/mailbox-connections"

/// What the edit form holds; ports are strings because that is what a person types.
struct AdminMailboxValues {
  var label = ""
  var username = ""
  var password = ""
  var imapHost = ""
  var imapPort = ""
  var imapSecurity = "tls"
  var smtpHost = ""
  var smtpPort = ""
  var smtpSecurity = "tls"

  init(_ stored: ChatValue) {
    label = stored["label"].text
    username = stored["username"].text
    imapHost = stored["imapHost"].text
    imapPort = String(stored["imapPort"].count)
    imapSecurity = stored["imapSecurity"].text
    smtpHost = stored["smtpHost"].text
    smtpPort = String(stored["smtpPort"].count)
    smtpSecurity = stored["smtpSecurity"].text
  }
}

private func adminPort(_ raw: String) -> Int? {
  guard let port = Int(raw.trimmingCharacters(in: .whitespaces)), port > 0, port <= 65_535 else { return nil }
  return port
}

private func adminTrimmed(_ raw: String) -> String {
  raw.trimmingCharacters(in: .whitespacesAndNewlines)
}

/// What the form cannot send as it stands, in words.
private func adminMailboxProblem(_ stored: ChatValue, _ values: AdminMailboxValues) -> String? {
  if adminTrimmed(values.imapHost).isEmpty || adminTrimmed(values.smtpHost).isEmpty {
    return adminText("mailConnections.edit.serverRequired")
  }
  let legs = [
    (values.imapHost, stored["imapHost"].text, values.imapPort),
    (values.smtpHost, stored["smtpHost"].text, values.smtpPort)
  ]
  let bad = legs.contains { host, before, port in
    let moved = adminTrimmed(host).lowercased() != before.lowercased()
    return adminTrimmed(port).isEmpty ? !moved : adminPort(port) == nil
  }
  return bad ? adminText("mailConnections.edit.invalidPort") : nil
}

/// Only what the person changed: the route keeps what it is not given.
private func adminMailboxChanges(_ stored: ChatValue, _ values: AdminMailboxValues) -> [String: Any] {
  var changes: [String: Any] = [:]
  let address = stored["address"].text
  let label = adminTrimmed(values.label).isEmpty ? address : adminTrimmed(values.label)
  let username = adminTrimmed(values.username).isEmpty ? address : adminTrimmed(values.username)
  if label != stored["label"].text { changes["label"] = label }
  if username != stored["username"].text { changes["username"] = username }
  if !values.password.isEmpty { changes["password"] = values.password }
  let hosts = [("imapHost", values.imapHost), ("smtpHost", values.smtpHost)]
  for (key, value) in hosts where adminTrimmed(value).lowercased() != stored[key].text.lowercased() {
    changes[key] = adminTrimmed(value)
  }
  let ports = [("imapPort", values.imapPort), ("smtpPort", values.smtpPort)]
  for (key, value) in ports {
    if let port = adminPort(value), port != stored[key].count { changes[key] = port }
  }
  let security = [("imapSecurity", values.imapSecurity), ("smtpSecurity", values.smtpSecurity)]
  for (key, value) in security where !value.isEmpty && value != stored[key].text {
    changes[key] = value
  }
  return changes
}

private func adminMailboxLockNote(_ stored: ChatValue) -> String? {
  if stored["clientsOnly"].yes {
    return stored["canChangeServers"].yes
      ? adminText("mailConnections.edit.usernameFixed")
      : adminText("mailConnections.edit.providerServers")
  }
  return stored["canChangeServers"].yes && stored["canChangeUsername"].yes
    ? nil : adminText("mailConnections.edit.serversLocked")
}

/// Why the servers refused an edit, naming the side that did.
private func adminMailboxFailure(_ failure: ChatFailure, _ stored: ChatValue) -> String {
  switch failure.code.uppercased() {
  case "PASSWORD_REQUIRED": return adminText("mailConnections.edit.passwordRequired")
  case "RATE_LIMITED": return adminText("mailConnections.edit.tooManyChecks")
  case "NOT_PERMITTED":
    return adminMailboxLockNote(stored) ?? adminText("mailConnections.edit.failed")
  case "CONNECTION_NOT_FOUND": return adminText("mailConnections.edit.changedMeanwhile")
  default: break
  }
  let imap = failure.details["imap"]
  let smtp = failure.details["smtp"]
  if imap != .null && smtp != .null {
    let legs = [imap["failure"].text, smtp["failure"].text]
    if legs.contains("credential_rejected") {
      return adminText("mailConnections.edit.credentialsRejected")
    }
    if legs.contains("insecure") { return adminText("mailConnections.setup.secureConnectionFailed") }
    if !imap["ok"].yes && !smtp["ok"].yes { return adminText("mailConnections.edit.serversFailed") }
    if !imap["ok"].yes { return adminText("mailConnections.edit.incomingFailed") }
    if !smtp["ok"].yes { return adminText("mailConnections.edit.outgoingFailed") }
  }
  switch failure.code.uppercased() {
  case "CREDENTIAL_REJECTED": return adminText("mailConnections.edit.credentialsRejected")
  case "INVALID_CERTIFICATE": return adminText("mailConnections.setup.secureConnectionFailed")
  case "SERVER_UNAVAILABLE": return adminText("mailConnections.edit.serversFailed")
  default: return adminText("mailConnections.edit.failed")
  }
}

struct AdminMailboxEditor: View {
  let session: AdminSession
  let connectionID: String
  let onSaved: () -> Void

  var body: some View {
    AdminPersonalLoad(
      key: "editable-\(connectionID)", failure: adminText("mailConnections.edit.loadFailed"),
      load: { try await session.get(adminMailboxEditPath + "/" + adminSegment(connectionID)) }
    ) { stored in
      AdminMailboxForm(
        session: session, stored: stored, values: AdminMailboxValues(stored), onSaved: onSaved)
    }
  }
}

struct AdminMailboxForm: View {
  let session: AdminSession
  let stored: ChatValue
  @State var values: AdminMailboxValues
  let onSaved: () -> Void
  @StateObject var runner = AdminPersonalRunner()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(stored["address"].text)
      AdminPersonalHint(text: adminText("mailConnections.edit.help"))
      if let note = adminMailboxLockNote(stored) {
        NessieNotice(note)
          .nessiePageMargin()
      }
      field(adminText("mailConnections.setup.nameConnection"), $values.label)
      server(
        adminText("mailConnections.setup.incoming"), host: $values.imapHost, port: $values.imapPort,
        security: $values.imapSecurity)
      server(
        adminText("mailConnections.setup.outgoing"), host: $values.smtpHost, port: $values.smtpPort,
        security: $values.smtpSecurity)
      field(adminText("mailConnections.setup.username"), $values.username)
        .disabled(!stored["canChangeUsername"].yes)
      password
      AdminPersonalProblem(message: runner.error)
      NessieButtonRow {
        NessieButton(adminText("common.save"), variant: .primary, isLoading: runner.isBusy) { save() }
      }
      .nessiePageMargin()
    }
  }

  private func field(_ label: String, _ text: Binding<String>) -> some View {
    NessieFormField(label) {
      NessieTextField(label, text: text)
    }
    .nessiePageMargin()
  }

  private var password: some View {
    NessieFormField(
      adminText("mailConnections.setup.password"), help: adminText("mailConnections.edit.encryptedOnly")
    ) {
      NessieTextField(
        adminText("mailConnections.edit.passwordKeep"), text: $values.password, isSecure: true)
    }
    .nessiePageMargin()
  }

  @ViewBuilder private func server(
    _ leg: String, host: Binding<String>, port: Binding<String>, security: Binding<String>
  ) -> some View {
    let locked = !stored["canChangeServers"].yes
    field(leg + " · " + adminText("mailConnections.setup.mailServer"), host)
      .disabled(locked)
    field(leg + " · " + adminText("mailConnections.setup.port"), port)
      .disabled(locked)
    let label = leg + " · " + adminText("mailConnections.setup.security")
    NessieFormField(label) {
      NessieSegmentedControl(
        label, selection: security, options: ["tls", "starttls"].map { NessieOption($0, $0.uppercased()) })
    }
    .disabled(locked)
    .nessiePageMargin()
  }

  private func save() {
    if let problem = adminMailboxProblem(stored, values) {
      runner.error = problem
      return
    }
    let changes = adminMailboxChanges(stored, values)
    if changes.isEmpty {
      onSaved()
      return
    }
    let movedServer = changes["imapHost"] != nil || changes["smtpHost"] != nil
    if movedServer && changes["password"] == nil {
      runner.error = adminText("mailConnections.edit.passwordForServer")
      return
    }
    runner.run(reload: false) {
      do {
        _ = try await session.patch(adminMailboxEditPath + "/" + adminSegment(stored.id), changes)
      } catch let failure as ChatFailure {
        throw ChatFailure(message: adminMailboxFailure(failure, stored))
      }
      onSaved()
    }
  }
}

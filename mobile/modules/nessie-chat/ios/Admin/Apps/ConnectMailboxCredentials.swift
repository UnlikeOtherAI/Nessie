import NessieUI
import SwiftUI

/// The password, one-server, one-leg and every-setting screens: each asks strictly more than the last.
struct ConnectMailboxCredentials: View {
  @ObservedObject var model: ConnectMailboxModel
  let session: AdminSession

  private var required: String { adminText("common.required") }

  var body: some View {
    let step = model.step
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      lead
      if step == .password, let result = model.discovery { passwordGuide(result) }
      if step == .password || step == .manual { nameField }
      if step == .manual { manualServers }
      if step == .server { serverField }
      if step == .leg { legFields }
      if step == .manual || step == .server { usernameField }
      NessieFormField(
        adminText("mailConnections.setup.password"),
        error: model.invalid == "password" ? required : nil
      ) {
        NessieTextField(
          "", text: $model.form.password, isSecure: true, hasError: model.invalid == "password"
        )
        .textContentType(.password)
      }
      .nessiePageMargin()
      if step == .manual {
        NessieSection {
          NessieListRow(
            adminText("mailConnections.setup.sameCredentials"),
            subtitle: adminText("mailConnections.setup.encryptedConnectionOnly"), titleLines: 3,
            subtitleLines: 8)
        }
      }
      AppsAction(
        title: model.connecting
          ? adminText("mailConnections.setup.connecting") : adminText("mailConnections.setup.connect"),
        variant: .primary, disabled: model.busy, loading: model.connecting
      ) {
        model.connect()
      }
      if step != .manual {
        AppsAction(title: adminText("mailConnections.setup.advancedSettings"), disabled: model.busy) {
          model.showManual()
        }
      }
      AppsAction(title: adminText("mailConnections.setup.back"), disabled: model.busy) {
        model.returnToAddress()
      }
    }
  }

  @ViewBuilder private var lead: some View {
    if model.step == .manual {
      NessieSection {
        NessieListRow(
          adminText("mailConnections.setup.manualTitle"),
          subtitle: adminText("mailConnections.setup.manualHelp"), subtitleLines: 6)
      }
      NessieFormField(
        adminText("mailConnections.setup.email"),
        error: model.invalid == "address" ? adminText("mailConnections.setup.validEmail") : nil
      ) {
        NessieTextField("", text: $model.form.address, hasError: model.invalid == "address")
          .keyboardType(.emailAddress)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
      }
      .nessiePageMargin()
    } else {
      NessieSection {
        NessieListRow(model.form.trimmedAddress)
      }
    }
  }

  @ViewBuilder private func passwordGuide(_ result: ChatValue) -> some View {
    let address = model.form.trimmedAddress
    let app = result["authentication"]["strategy"].text == "app_password"
      || (model.clientsOnly && result["provider"].text == "google" && ConnectMailboxRules.isGmail(address))
    if app {
      let account = ConnectMailboxRules.appPasswordAccount(result)
      NessieSection {
        NessieListRow(
          adminText("mailConnections.setup.appSpecificPassword"),
          subtitle: adminText("mailConnections.setup.appPasswordGuidance", ["account": account]),
          subtitleLines: 8)
      }
      if let url = ConnectMailboxRules.appPasswordPage(result) {
        AppsAction(title: adminText("mailConnections.setup.openAccount", ["account": account])) {
          session.openExternal(url)
        }
      }
    } else {
      NessieNotice(
        ConnectMailboxRules.hasTrustedSettings(result)
          ? adminText(
            "mailConnections.setup.signInProvider", ["provider": result["ui"]["providerName"].text])
          : adminText("mailConnections.setup.enterPassword")
      )
      .nessiePageMargin()
    }
  }

  private var nameField: some View {
    NessieFormField(adminText("mailConnections.setup.nameConnection")) {
      NessieTextField(
        model.scope == "team"
          ? adminText("mailConnections.setup.supportInbox") : adminText("mailConnections.setup.workEmail"),
        text: $model.form.label)
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var manualServers: some View {
    MailServerFields(
      leg: "imap", host: $model.form.imapHost, port: $model.form.imapPort,
      security: $model.form.imapSecurity)
    MailServerFields(
      leg: "smtp", host: $model.form.smtpHost, port: $model.form.smtpPort,
      security: $model.form.smtpSecurity)
  }

  @ViewBuilder private var serverField: some View {
    NessieSection {
      NessieListRow(
        adminText("mailConnections.setup.whereMail"),
        subtitle: adminText(
          "mailConnections.setup.portsExplain", ["address": model.form.trimmedAddress]),
        subtitleLines: 8)
    }
    NessieFormField(
      adminText("mailConnections.setup.mailServer"),
      help: adminText("mailConnections.setup.serverHint"),
      error: model.invalid == "server" ? required : nil
    ) {
      NessieTextField("", text: $model.form.server, hasError: model.invalid == "server")
        .keyboardType(.URL)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var legFields: some View {
    if let leg = model.legToFix, let diagnosis = model.diagnosis {
      let imap = leg == "imap"
      let working = diagnosis[imap ? "smtp" : "imap"]
      let protocolName = leg.uppercased()
      let direction = imap
        ? adminText("mailConnections.setup.outgoing") : adminText("mailConnections.setup.incoming")
      NessieNotice(
        adminText(
          "mailConnections.setup.legHelp",
          [
            "action": imap
              ? adminText("mailConnections.setup.receives") : adminText("mailConnections.setup.sends"),
            "direction": direction.lowercased(), "protocol": protocolName,
            "hostPart": working["host"].appsText.map {
              adminText("mailConnections.setup.legHostPart", ["host": $0])
            } ?? "",
          ])
      )
      .nessiePageMargin()
      NessieFormField(
        protocolName + " · " + adminText("mailConnections.setup.mailServer"),
        error: model.invalid == "host" ? required : nil
      ) {
        NessieTextField(
          "", text: imap ? $model.form.imapHost : $model.form.smtpHost, hasError: model.invalid == "host"
        )
        .keyboardType(.URL)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
      }
      .nessiePageMargin()
      NessieFormField(
        adminText("mailConnections.setup.port"),
        help: adminText("mailConnections.setup.leavePort", ["protocol": protocolName])
      ) {
        NessieTextField(
          adminText("mailConnections.setup.automatic"),
          text: imap ? $model.form.imapPort : $model.form.smtpPort
        )
        .keyboardType(.numberPad)
      }
      .nessiePageMargin()
    }
  }

  private var usernameField: some View {
    NessieFormField(adminText("mailConnections.setup.username")) {
      NessieTextField(
        model.form.trimmedAddress.isEmpty
          ? adminText("mailConnections.setup.usualEmail") : model.form.trimmedAddress,
        text: $model.form.username
      )
      .textInputAutocapitalization(.never)
      .autocorrectionDisabled()
    }
    .nessiePageMargin()
  }
}

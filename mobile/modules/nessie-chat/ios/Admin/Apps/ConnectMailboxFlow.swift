import NessieUI
import SwiftUI

/// One address-first mailbox connection, for a person's own mail or a team's, inside its sheet.
struct ConnectMailboxFlow: View {
  let session: AdminSession
  private let onCancel: () -> Void
  private let onConnected: (ChatValue) -> Void
  @StateObject private var model: ConnectMailboxModel
  @State private var details = false
  @State private var help = false

  init(
    session: AdminSession, scope: String, teamID: String = "", clientsOnly: Bool = false,
    initialProvider: String? = nil, onCancel: @escaping () -> Void,
    onConnected: @escaping (ChatValue) -> Void
  ) {
    self.session = session
    self.onCancel = onCancel
    self.onConnected = onConnected
    _model = StateObject(
      wrappedValue: ConnectMailboxModel(
        session: session, scope: scope, teamID: teamID, clientsOnly: clientsOnly,
        initialProvider: initialProvider))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      feedback
      switch model.step {
      case .start: start
      case .existing: existing
      case .confirmation: confirmation
      case .sharedCredential: sharedCredential
      case .password, .server, .leg, .manual: ConnectMailboxCredentials(model: model, session: session)
      }
    }
    .task {
      model.onClose = onCancel
      model.onConnected = onConnected
      await model.loadProviders()
    }
    .task(id: "\(model.step.rawValue):\(model.form.trimmedAddress)") { await model.addressRested() }
  }

  @ViewBuilder private var feedback: some View {
    if let notice = model.notice { NessieNotice(notice).nessiePageMargin() }
    AppsFailure(message: model.error)
    let lines = model.technicalDetails
    if !lines.isEmpty {
      NessieDisclosure(adminText("mailConnections.setup.technicalDetails"), isExpanded: $details) {
        AppsProse(text: lines.joined(separator: "\n"))
      }
    }
  }

  private var cancel: some View {
    AppsAction(title: adminText("mailConnections.setup.cancel"), disabled: model.busy, action: onCancel)
  }

  private var back: some View {
    AppsAction(title: adminText("mailConnections.setup.back"), disabled: model.busy) {
      model.returnToAddress()
    }
  }

  @ViewBuilder private var start: some View {
    NessieFormField(
      adminText("mailConnections.setup.email"), help: adminText("mailConnections.setup.emailPrompt")
    ) {
      NessieTextField("", text: $model.form.address)
        .keyboardType(.emailAddress)
        .textContentType(.emailAddress)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .disabled(model.busy)
    }
    .nessiePageMargin()
    if let discovery = model.discovery {
      NessieNotice(
        adminText(
          "mailConnections.setup.providerDetected", ["provider": discovery["ui"]["providerName"].text])
      )
      .nessiePageMargin()
    } else if model.discovering {
      NessieSpinner(adminText("mailConnections.setup.lookingUp"))
    }
    AppsAction(
      title: model.submitting
        ? adminText("mailConnections.setup.finding") : adminText("mailConnections.setup.continue"),
      variant: .primary, disabled: model.busy
    ) {
      Task { await model.continueFromAddress() }
    }
    providerRows
    cancel
  }

  private var providerRows: some View {
    NessieSection(adminText("mailConnections.setup.chooseProvider")) {
      oauthRow("google", title: "Google")
      oauthRow("microsoft", title: "Microsoft")
      NessieListRow("iCloud") { model.guide(adminText("mailConnections.setup.icloudNotice")) }
      NessieListRow(adminText("mailConnections.setup.otherProvider")) {
        model.guide(adminText("mailConnections.setup.otherNotice"))
      }
      NessieListRow(
        adminText("mailConnections.setup.help"),
        subtitle: help ? adminText("mailConnections.setup.helpText") : nil, subtitleLines: 8
      ) {
        help.toggle()
      }
    }
  }

  private func oauthRow(_ provider: String, title: String) -> some View {
    let unavailable = model.providers[provider] == false
    return NessieListRow(
      title, subtitle: unavailable ? adminText("mailConnections.setup.notConfigured") : nil,
      action: unavailable || model.busy ? nil : {
        if !model.clientsOnly && (provider == "google" || model.scope == "user") {
          let hint = model.form.trimmedAddress
          Task { await model.beginOAuth(provider, loginHint: hint) }
        } else {
          model.guide(adminText("mailConnections.setup.sharedNotice"))
        }
      })
  }

  @ViewBuilder private var existing: some View {
    let adoptable = model.discovery?["existingConnection"]["adoptable"].yes ?? false
    let detail = adoptable
      ? adminText("mailConnections.setup.adoptHelp")
      : model.scope == "user" ? adminText("mailConnections.setup.existingAssistant") : nil
    NessieSection {
      NessieListRow(
        adoptable
          ? adminText("mailConnections.setup.adoptLead") : adminText("mailConnections.setup.existing"),
        subtitle: detail, titleLines: 3, subtitleLines: 8)
    }
    AppsAction(
      title: adoptable
        ? adminText("mailConnections.setup.adoptAction") : adminText("mailConnections.setup.openExisting"),
      variant: .primary, disabled: model.busy, loading: model.adopting
    ) {
      if adoptable { model.adopt() } else { model.openExisting() }
    }
    cancel
  }

  @ViewBuilder private var confirmation: some View {
    if let result = model.discovery {
      let oauth = model.clientsOnly ? nil : ConnectMailboxRules.oauthProvider(result, scope: model.scope)
      let provider = result["ui"]["providerName"].text
      NessieSection {
        NessieListRow(
          adminText("mailConnections.setup.foundServices", ["domain": result["domain"].text]),
          subtitle: adminText("mailConnections.setup.chooseConnection"), titleLines: 3, subtitleLines: 4)
      }
      AppsAction(
        title: oauth != nil
          ? adminText("mailConnections.setup.signInSecurely", ["provider": provider])
          : ConnectMailboxRules.methodLabel(result["preferredConnector"]["type"].text),
        variant: .primary, disabled: model.busy
      ) {
        Task { await model.continueWith(result, confirmed: true) }
      }
      NessieSection {
        NessieListRow(
          adminText("mailConnections.setup.differentSettings"),
          subtitle: adminText("mailConnections.setup.secureServerSettings"), accessory: .chevron,
          subtitleLines: 4, action: model.busy ? nil : { model.showManual() })
      }
    }
    back
  }

  @ViewBuilder private var sharedCredential: some View {
    if let result = model.discovery {
      NessieSection {
        NessieListRow(
          adminText("mailConnections.setup.emailSignInUnavailable"),
          subtitle: ConnectMailboxRules.unavailableMessage(result), titleLines: 3, subtitleLines: 8)
      }
      AppsAction(title: adminText("mailConnections.setup.advancedSettings")) { model.showManual() }
    }
    back
  }
}

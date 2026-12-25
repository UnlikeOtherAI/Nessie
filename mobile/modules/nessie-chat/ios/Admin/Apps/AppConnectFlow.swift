import NessieUI
import SwiftUI

/// The review and progress of one connection, used in a sheet and on the connect page.
struct AppConnectFlow: View {
  let session: AdminSession
  let app: ChatValue
  var initialScope = "user"
  /// The account to sign in again, instead of adding one.
  var reconnect: ChatValue?
  /// The connection is the person's own and nobody else's, so the audience is not asked.
  var personalOnly = false
  let onClose: () -> Void

  @StateObject private var model = AppConnectModel()
  @State private var audience = AppAudienceDraft()
  @State private var label = ""
  @State private var values: [String: String] = [:]
  @State private var errors: [String: String] = [:]
  @State private var computers: [ChatValue] = []
  @State private var customID = UUID().uuidString.lowercased()
  @State private var technical = false
  @State private var addingKey = false
  @State private var started = false

  private var slug: String { app["slug"].appsText ?? app.id }
  private var name: String { app["displayName"].text }
  private var isT3: Bool {
    app.id == AppConnectCopy.devT3ID && app["connectionFields"].items.contains { $0["key"].text == "instanceHost" }
  }

  private var signInFields: [ChatValue] {
    app["authMethod"].text == "oauth2" || app["fieldsBeforeConnect"].yes ? app["connectionFields"].items : []
  }

  private var onlyMe: Bool {
    personalOnly || app.id == AppConnectCopy.shopifyID
      || (isT3 && computers.contains { $0["t3ConnectHost"].text == values["instanceHost"] })
  }

  private var effectiveScope: String {
    if let reconnect {
      let scope = reconnect["scopeType"].text
      return scope == "system" || scope == "organization" ? "team" : scope
    }
    return onlyMe ? "user" : audience.choice
  }

  private var canShare: Bool {
    (reconnect.map { $0["canDisconnect"].yes } ?? true)
      && app["authMethod"].text == "api_key" && effectiveScope != "user"
  }

  private var title: String {
    if reconnect != nil { return adminText("apps.connect.reconnectTitle", ["name": name]) }
    return model.step == .form
      ? adminText("apps.connect.reviewTitle", ["name": name])
      : adminText("apps.connect.connectTitle", ["name": name])
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(title)
      if let line = AppConnectCopy.publisher(app) { AppsProse(text: line) }
      switch model.step {
      case .form:
        if reconnect == nil { form } else { NessieSpinner() }
      case .needsSecret:
        secretPrompt
      case .needsClient:
        AppClientForm(
          session: session, app: app, slug: slug, model: model, values: $values, onCancel: close)
      case .connected:
        NessieNotice(adminText("apps.connect.readyToUse", ["name": name]), tone: .success).nessiePageMargin()
        AppsAction(title: adminText("apps.connect.done"), variant: .primary, action: close)
      case .failed:
        failure
      case .probing, .authorizing, .verifying:
        progress
      }
    }
    .task {
      guard !started else { return }
      started = true
      audience.choice = initialScope
      if let reconnect { model.reconnect(session, slug: slug, connectionID: reconnect.id) }
      if isT3 && reconnect == nil {
        if let answer = try? await session.get("/api/v1/executors/dev/machines/t3-connect") {
          computers = answer["computers"].items.isEmpty ? answer.items : answer["computers"].items
          if values["instanceHost"] == nil, let host = computers.first?["t3ConnectHost"].appsText {
            values["instanceHost"] = host
          }
        }
      }
    }
    .onChange(of: model.fieldIssues.map { $0.key + $0.code }) { _, _ in
      for issue in model.fieldIssues { errors[issue.key] = issue.code }
    }
    .onDisappear { model.stop() }
  }

  private func close() {
    model.stop()
    onClose()
  }

  @ViewBuilder private var form: some View {
    AppGuideRow(session: session, slug: app["slug"].text)
    if isT3 && !computers.isEmpty {
      NessieSection(adminText("dev.t3.columns.runsOn")) {
        ForEach(computers, id: \.id) { computer in
          NessieChoiceRow(
            computer.label, isSelected: values["instanceHost"] == computer["t3ConnectHost"].text
          ) {
            values["instanceHost"] = computer["t3ConnectHost"].text
          }
        }
      }
    }
    AppConnectionFields(app: app, fields: signInFields, values: $values, errors: errors)
    NessieFormField(adminText("apps.nativeTools.account")) {
      NessieTextField(adminText("apps.nativeTools.account"), text: $label)
    }
    .nessiePageMargin()
    NessieSection {
      NessieListRow(
        adminText("apps.connect.authentication"), subtitle: AppConnectCopy.authExpectation(app),
        meta: AppConnectCopy.authType(app), subtitleLines: 5)
      if onlyMe {
        NessieListRow(adminText("apps.connect.audience"), subtitle: adminText("apps.connect.justYou"))
      }
    }
    if !onlyMe {
      AppAudienceForm(session: session, draft: $audience)
      if audience.choice == "user" { AppMandatorySettings(session: session, appID: app.id) }
    }
    AppsAction(
      title: adminText("apps.connect.connectTitle", ["name": name]), variant: .primary,
      disabled: !onlyMe && !audience.ready, action: begin)
    AppsAction(title: adminText("apps.connect.cancel"), action: close)
  }

  private func begin() {
    let draft = onlyMe ? AppAudienceDraft() : audience
    guard draft.ready else { return }
    errors = AppConnectCopy.missing(signInFields, values)
    guard errors.isEmpty else { return }
    var body: [String: Any] = ["scopeType": draft.choice]
    if draft.choice == "custom" {
      body["scopeId"] = customID
      body["customAudience"] = draft.custom
    } else if !draft.scopeID.isEmpty {
      body["scopeId"] = draft.scopeID
    }
    let account = label.trimmingCharacters(in: .whitespacesAndNewlines)
    if !account.isEmpty { body["accountLabel"] = account }
    if !signInFields.isEmpty { body["connectionFields"] = AppConnectCopy.values(signInFields, values) }
    model.connect(session, slug: slug, body: body)
  }

  @ViewBuilder private var secretPrompt: some View {
    if addingKey {
      AppSecretForm(
        session: session, app: app, connectionID: model.connectionID, canShare: canShare, values: values,
        onCancel: { addingKey = false }, onSaved: {
          addingKey = false
          model.keySaved(session, slug: slug)
        })
    } else {
      NessieNotice(adminText("apps.connect.keyIntro", ["name": name])).nessiePageMargin()
      AppsAction(title: adminText("apps.connect.addKey"), variant: .primary) { addingKey = true }
      AppsAction(title: adminText("apps.connect.cancel"), action: close)
    }
  }

  @ViewBuilder private var failure: some View {
    NessieNotice(model.errorText(app: name), tone: .danger).nessiePageMargin()
    if model.canRetry {
      AppsAction(title: adminText("apps.connectFlow.tryAgain"), variant: .primary) { model.retry() }
    }
    NessieSection {
      NessieDisclosure(adminText("apps.connect.technicalDetails"), isExpanded: $technical) {
        AppsProse(text: AppsText.join([model.errorCode, model.errorDetail]))
      }
    }
    AppsAction(title: adminText("apps.connect.cancel"), action: close)
  }

  private var steps: [NessieStep] {
    let step = model.step
    var list = [
      NessieStep(
        adminText("apps.connectFlow.checkingServer"), state: step == .probing ? .current : .done)
    ]
    if model.requiresAuthorization {
      list.append(
        NessieStep(
          adminText("apps.connectFlow.signingIn", ["provider": name]),
          state: step == .authorizing ? .current : (step == .probing ? .pending : .done)))
    }
    list.append(
      NessieStep(
        adminText("apps.connectFlow.loadingCapabilities"), state: step == .verifying ? .current : .pending))
    return list
  }

  @ViewBuilder private var progress: some View {
    AppsProse(
      text: model.requiresAuthorization
        ? adminText("apps.connect.signInAsked", ["name": name])
        : adminText("apps.connect.startingSignIn", ["name": name]))
    NessieStepList(steps).nessiePageMargin()
    if model.step == .authorizing {
      AppsProse(
        text: adminText("apps.connect.waiting", ["provider": name]) + "\n"
          + adminText("apps.connect.finishSignIn"))
      if model.slow {
        AppsProse(text: adminText("apps.connect.stillWaiting", ["provider": name]))
      }
      AppsAction(title: adminText("apps.connect.reopenSignIn")) { model.reopen(session) }
    }
    AppsAction(
      title: adminText("apps.connect.cancel"), disabled: model.step != .authorizing
    ) {
      if reconnect != nil { close() } else { model.reset() }
    }
  }
}

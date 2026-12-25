import NessieUI
import SwiftUI

/// Stores the key a connection signs in with. The key is cleared from the field as soon as it is sent.
struct AppSecretForm: View {
  let session: AdminSession
  let app: ChatValue
  let connectionID: String
  let canShare: Bool
  let values: [String: String]
  let onCancel: () -> Void
  let onSaved: () -> Void

  @State private var secret = ""
  @State private var shared = false
  @State private var fields: [String: String] = [:]
  @State private var errors: [String: String] = [:]
  @State private var missing = false
  @State private var started = false
  @StateObject private var write = AppsWrite()

  private var list: [ChatValue] { app["connectionFields"].items }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("apps.secret.title"))
      AppsProse(text: adminText("apps.secret.description"))
      AppGuideRow(session: session, slug: app["slug"].text)
      AppConnectionFields(app: app, fields: list, values: $fields, errors: errors)
      if canShare {
        NessieFormField(adminText("apps.secret.audience")) {
          NessieSegmentedControl(
            adminText("apps.secret.audience"), selection: $shared,
            options: [
              NessieOption(false, adminText("apps.secret.personal")),
              NessieOption(true, adminText("apps.secret.shared")),
            ])
        }
        .nessiePageMargin()
      }
      AppsProse(
        text: !canShare
          ? adminText("apps.secret.personalOnly")
          : shared ? adminText("apps.secret.sharedHelp") : adminText("apps.secret.personalHelp"))
      NessieFormField(
        adminText("apps.secret.keyLabel"), isRequired: true,
        error: missing ? adminText("apps.secret.enterKey") : nil
      ) {
        NessieTextField(adminText("apps.secret.keyLabel"), text: $secret, isSecure: true, hasError: missing)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
      }
      .nessiePageMargin()
      AppsFailure(message: write.failure)
      AppsAction(
        title: write.busy ? adminText("apps.secret.saving") : adminText("apps.secret.save"), variant: .primary,
        loading: write.busy, action: save)
      AppsAction(title: adminText("apps.connect.cancel"), disabled: write.busy, action: onCancel)
    }
    .task {
      if !started {
        started = true
        if app["fieldsBeforeConnect"].yes { fields = values }
      }
    }
  }

  private func save() {
    let key = secret.trimmingCharacters(in: .whitespacesAndNewlines)
    missing = key.isEmpty
    errors = AppConnectCopy.missing(list, fields)
    guard !key.isEmpty, errors.isEmpty else { return }
    var body: [String: Any] = ["secret": key, "shared": canShare && shared]
    if !list.isEmpty { body["connectionFields"] = AppConnectCopy.values(list, fields) }
    secret = ""
    write.run(session, fallback: adminText("apps.secret.saveError")) {
      do {
        try await session.post(
          "/api/v1/integrations/mcp/instances/\(adminSegment(connectionID))/secret", body)
        onSaved()
      } catch let failure as ChatFailure where failure.code == "CONNECTION_FIELDS_INVALID" {
        for issue in failure.details["connectionFields"].items {
          errors[issue["key"].text] = issue["code"].text
        }
        throw failure
      }
    }
  }
}

/// The person's own sign-in client, for an app that only accepts one registered by them.
struct AppClientForm: View {
  let session: AdminSession
  let app: ChatValue
  let slug: String
  @ObservedObject var model: AppConnectModel
  @Binding var values: [String: String]
  let onCancel: () -> Void

  @State private var clientID = ""
  @State private var clientSecret = ""
  @State private var errors: [String: String] = [:]
  @State private var idMissing = false
  @State private var secretMissing = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AppsProse(text: AppConnectCopy.clientInstructions(app, serviceAccount: model.serviceAccount))
      if !model.redirectURI.isEmpty {
        NessieSectionHeader(adminText("apps.ownClient.redirectUri"))
        NessieCodeBlock(model.redirectURI).nessiePageMargin()
        AppsAction(title: adminText("common.copy")) { UIPasteboard.general.string = model.redirectURI }
      }
      AppConnectionFields(app: app, fields: app["connectionFields"].items, values: $values, errors: errors)
      NessieFormField(
        adminText("apps.ownClient.clientId"), isRequired: true,
        error: idMissing ? adminText("common.required") : nil
      ) {
        NessieTextField(adminText("apps.ownClient.clientId"), text: $clientID, hasError: idMissing)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
      }
      .nessiePageMargin()
      NessieFormField(
        adminText("apps.ownClient.clientSecret"), isRequired: true,
        help: adminText("apps.ownClient.secretNote"),
        error: secretMissing ? adminText("common.required") : nil
      ) {
        NessieTextField(
          adminText("apps.ownClient.clientSecret"), text: $clientSecret, isSecure: true,
          hasError: secretMissing
        )
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
      }
      .nessiePageMargin()
      AppsAction(title: adminText("apps.ownClient.save"), variant: .primary, action: save)
      AppsAction(title: adminText("apps.connect.cancel"), action: onCancel)
    }
  }

  private func save() {
    let fields = app["connectionFields"].items
    let id = clientID.trimmingCharacters(in: .whitespacesAndNewlines)
    let secret = clientSecret.trimmingCharacters(in: .whitespacesAndNewlines)
    errors = AppConnectCopy.missing(fields, values)
    idMissing = id.isEmpty
    secretMissing = secret.isEmpty
    guard errors.isEmpty, !id.isEmpty, !secret.isEmpty else { return }
    var body: [String: Any] = ["clientId": id, "clientSecret": secret]
    if !fields.isEmpty { body["connectionFields"] = AppConnectCopy.values(fields, values) }
    clientSecret = ""
    model.saveClient(session, slug: slug, body: body)
  }
}

/// Whether the team, the organisation or a project asks each member to connect this app.
struct AppMandatorySettings: View {
  let session: AdminSession
  let appID: String
  @State private var projects: [ChatValue] = []
  @State private var projectID = ""
  @State private var turn = 0
  @State private var state = ChatValue.null
  @State private var ranks: [String: String] = [:]
  @StateObject private var write = AppsWrite()

  private var path: String { "/api/v1/integrations/apps/\(adminSegment(appID))/mandatory-actions" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      LoadStandIn()
      if state["manageTeam"].yes || state["manageOrganization"].yes {
        NessieSection {
          if state["manageTeam"].yes { control("team") }
          if state["manageOrganization"].yes {
            control("organization")
            control("project")
          }
        }
        if state["manageOrganization"].yes {
          NessieFormField(adminText("apps.connect.chooseProject")) {
            NessieSelect(
              adminText("apps.connect.chooseProject"), selection: $projectID,
              options: [NessieOption("", adminText("apps.connect.chooseProject"))]
                + projects.map { NessieOption($0.id, $0.label) })
          }
          .nessiePageMargin()
        }
        AppsProse(text: adminText("apps.mandatory.personal"))
        AppsFailure(message: write.failure)
      }
    }
    .task(id: turn) {
      if let answer = try? await session.get(path) {
        state = answer
        if answer["manageOrganization"].yes {
          projects = (try? await session.get("/api/v1/tasks/projects").items) ?? []
        }
      }
    }
  }

  private func rule(_ scope: String) -> ChatValue? {
    state["rules"].items.first {
      $0["scopeType"].text == scope && (scope != "project" || $0["scopeId"].text == projectID)
    }
  }

  private func control(_ scope: String) -> some View {
    let current = rule(scope)
    let order = Int(current?["sortOrder"].appsNumber ?? 100)
    return VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSwitchRow(
        adminText("apps.mandatory.\(scope)"),
        isOn: Binding(get: { current != nil }, set: { save(scope, required: $0, order: order) }),
        isBusy: write.busy
      )
      .disabled(write.busy || (scope == "project" && projectID.isEmpty))
      if current != nil {
        NessieFormField(adminText("apps.mandatory.order")) {
          NessieTextField(
            String(order), text: Binding(get: { ranks[scope] ?? String(order) }, set: { ranks[scope] = $0 })
          )
          .keyboardType(.numberPad)
        }
        .nessiePageMargin()
        AppsAction(title: adminText("common.save"), disabled: write.busy) {
          if let value = Int(ranks[scope] ?? String(order)), (0...10000).contains(value) {
            save(scope, required: true, order: value)
          }
        }
      }
    }
  }

  private func save(_ scope: String, required: Bool, order: Int) {
    var body: [String: Any] = ["scopeType": scope, "required": required, "sortOrder": order]
    if scope == "project" { body["projectId"] = projectID }
    write.run(session, fallback: adminText("apps.mandatory.saveError")) {
      try await session.put(path, body)
      ranks[scope] = nil
      turn += 1
    }
  }
}

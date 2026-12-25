import NessieUI
import SwiftUI

/// One mailbox's signature: whether it uses the company's, and whose name it carries.
struct AccountSignatureBlock: View {
  let session: AdminSession
  let accountID: String
  let address: String
  let onEditTemplate: () -> Void

  @State private var settings: ChatValue?
  @State private var overview: ChatValue = .null
  @State private var people: [ChatValue] = []
  @State private var personValues: [String: String] = [:]
  @State private var subtitle = ""
  @State private var failure: String?
  @State private var saveFailure: String?
  @State private var turn = 0
  @StateObject private var write = AppsWrite()

  private var path: String { "/api/v1/identity/accounts/\(adminSegment(accountID))/signature" }
  private var template: ChatValue { overview["template"] }
  private var configured: Bool { !template.appsMissing && SignatureContent.hasContent(template) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      LoadStandIn()
      AppsProse(text: adminText("emailSignatures.mailbox.description"))
      if let failure {
        NessieErrorState(failure, layout: .inline) { turn += 1 }
      } else if let settings {
        content(settings)
      } else {
        NessieSpinner(adminText("emailSignatures.mailbox.loading"))
      }
    }
    .task(id: turn) { await load() }
  }

  private func load() async {
    failure = nil
    do {
      let loaded = try await session.get(path)
      overview = try await session.get("/api/v1/comms/email-signature")
      if Task.isCancelled { return }
      settings = loaded
      subtitle = loaded["agentSubtitle"].text
    } catch is CancellationError {
      return
    } catch {
      failure = adminText("emailSignatures.mailbox.loadError")
      return
    }
    if session.viewer.isUOA {
      let members = try? await session.get("/api/v1/identity/team/members")
      people = (members?["items"].items ?? []).filter { !$0["userId"].text.isEmpty }
    } else {
      people = (try? await session.get("/api/v1/identity/users").items) ?? []
    }
  }

  private func personID(_ person: ChatValue) -> String {
    session.viewer.isUOA ? person["userId"].text : person.id
  }

  private func personName(_ person: ChatValue) -> String {
    person["displayName"].appsText ?? person["email"].appsText ?? adminText("settings.members.unnamed")
  }

  @ViewBuilder private func content(_ settings: ChatValue) -> some View {
    let editable = settings["canManage"].appsBool != false
    let busy = write.busy || !editable
    let enabled = settings["enabled"].yes
    let source = settings["source"].text == "company"
      ? adminText("emailSignatures.mailbox.followsCompany")
      : adminText("emailSignatures.mailbox.addressChoice")
    AppsFailure(message: saveFailure)
    NessieSection {
      if configured {
        NessieSwitchRow(
          adminText("emailSignatures.mailbox.use"), detail: source,
          isOn: Binding(get: { enabled }, set: { change(["enabled": $0]) }), isBusy: write.busy
        )
        .disabled(busy)
      } else {
        NessieListRow(source, subtitle: adminText("emailSignatures.mailbox.noTemplate"), subtitleLines: 6)
      }
    }
    if overview["canManage"].yes {
      AppsAction(title: adminText("emailSignatures.mailbox.editTemplate"), action: onEditTemplate)
    }
    if editable && settings["source"].text == "address" {
      AppsAction(title: adminText("emailSignatures.mailbox.resetToCompany"), disabled: busy) {
        change(["enabled": NSNull()])
      }
    }
    if configured && enabled { identity(settings, editable: editable, busy: busy) }
  }

  @ViewBuilder private func identity(_ settings: ChatValue, editable: Bool, busy: Bool) -> some View {
    let kind = settings["agentIdentity"].text
    let agent = kind == "agent"
    let contact = settings["contactUserId"].text
    let person = agent ? nil : people.first { personID($0) == contact }
    AppsProse(text: adminText("emailSignatures.mailbox.identityDescription"))
    let title = adminText("emailSignatures.mailbox.identityTitle")
    if busy {
      NessieValueRow(
        title,
        value: agent
          ? adminText("emailSignatures.mailbox.identityAgent")
          : adminText("emailSignatures.mailbox.identityPerson"))
    } else {
      NessieSegmentedControl(
        title, selection: Binding(get: { kind }, set: { change(["agentIdentity": $0]) }),
        options: [
          NessieOption("person", adminText("emailSignatures.mailbox.identityPerson")),
          NessieOption("agent", adminText("emailSignatures.mailbox.identityAgent")),
        ]
      )
      .nessiePageMargin()
    }
    if agent && editable { subtitleField(busy) }
    if !agent {
      if !busy { personPicker(contact) }
      if let person {
        let id = personID(person)
        AppsProse(
          text: adminText(
            "emailSignatures.mailbox.personDetailsHint", ["name": personName(person)]))
        if editable {
          SignatureValuesForm(
            session: session, userID: id, fields: overview["fields"].items
          ) { personValues = $0 }
          .id(id)
        }
      }
    }
    preview(settings, person: person)
  }

  private func subtitleField(_ busy: Bool) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(
        adminText("emailSignatures.mailbox.subtitleLabel"),
        help: adminText("emailSignatures.mailbox.subtitleHint")
      ) {
        NessieTextField(adminText("emailSignatures.mailbox.subtitleDefault"), text: $subtitle)
          .disabled(busy)
      }
      .nessiePageMargin()
      AppsAction(title: adminText("emailSignatures.mailbox.subtitleSave"), disabled: busy) {
        let value = subtitle.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.isEmpty {
          change(["agentSubtitle": NSNull()])
        } else {
          change(["agentSubtitle": value])
        }
      }
    }
  }

  private func personPicker(_ contact: String) -> some View {
    var options = [NessieOption("", adminText("emailSignatures.mailbox.personPlaceholder"))]
    options += people.map { NessieOption(personID($0), personName($0)) }
    let label = adminText("emailSignatures.mailbox.personLabel")
    let missing = !contact.isEmpty && !people.isEmpty && !people.contains { personID($0) == contact }
    return NessieFormField(label, error: missing ? adminText("emailSignatures.mailbox.personMissing") : nil) {
      NessieSelect(
        label,
        selection: Binding(
          get: { contact },
          set: { id in
            if id.isEmpty {
              change(["contactUserId": NSNull()])
            } else {
              change(["contactUserId": id])
            }
          }),
        options: options)
    }
    .nessiePageMargin()
  }

  private func previewValues(_ settings: ChatValue, person: ChatValue?) -> [String: String] {
    var values: [String: String] = ["EMAIL": address]
    if let person {
      values.merge(personValues) { _, new in new }
      values["FULL_NAME"] = session.viewer.isUOA ? "" : personName(person)
    } else {
      values["FULL_NAME"] = adminText("emailSignatures.mailbox.agentFallbackName")
      values["POSITION"] = settings["agentSubtitle"].appsText
        ?? adminText("emailSignatures.mailbox.subtitleDefault")
    }
    return values
  }

  @ViewBuilder private func preview(_ settings: ChatValue, person: ChatValue?) -> some View {
    let values = previewValues(settings, person: person)
    let title = adminText("emailSignatures.mailbox.previewTitle")
    let who = person.map {
      adminText("emailSignatures.mailbox.previewPerson", ["name": personName($0)])
    } ?? adminText("emailSignatures.mailbox.previewAgent")
    NessieSectionHeader(title)
    AppsProse(text: who)
    SignaturePreviewBlock(
      text: SignatureContent.filled(
        template["bodyMarkdown"].text, values: values, fields: overview["fields"].items),
      smallPrint: template["design"]["smallPrint"].text)
  }

  private func change(_ patch: [String: Any]) {
    saveFailure = nil
    write.run(session, fallback: adminText("emailSignatures.mailbox.saveError")) {
      do {
        try await session.put(path, patch)
      } catch {
        saveFailure = session.errorMessage(
          error, fallback: adminText("emailSignatures.mailbox.saveError"))
        return
      }
      settings = try await session.get(path)
    }
  }
}

/// The details one person's signature is filled from.
struct SignatureValuesForm: View {
  let session: AdminSession
  let userID: String
  let fields: [ChatValue]
  let onValues: ([String: String]) -> Void

  @State private var draft: [String: String] = [:]
  @State private var loaded = false
  @State private var failed = false
  @State private var saved = false
  @State private var turn = 0
  @StateObject private var write = AppsWrite()

  private var path: String { "/api/v1/comms/email-signature/values/\(adminSegment(userID))" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      LoadStandIn()
      if fields.isEmpty {
        AppsProse(text: adminText("emailSignatures.details.noFields"))
      } else if failed {
        NessieErrorState(adminText("emailSignatures.details.loadError"), layout: .inline) { turn += 1 }
      } else if !loaded {
        NessieSpinner(adminText("emailSignatures.details.loading"))
      } else {
        form
      }
    }
    .task(id: turn) { await load() }
  }

  @ViewBuilder private var form: some View {
    ForEach(fields, id: \.id) { field in
      let key = field["key"].text
      NessieFormField(field["label"].text) {
        NessieTextField("", text: Binding(get: { draft[key] ?? "" }, set: { draft[key] = $0 }))
          .disabled(write.busy)
      }
      .nessiePageMargin()
    }
    AppsFailure(message: write.failure)
    if saved { NessieNotice(adminText("emailSignatures.details.saved"), tone: .success).nessiePageMargin() }
    AppsAction(
      title: write.busy
        ? adminText("emailSignatures.details.saving") : adminText("emailSignatures.details.save"),
      variant: .primary, disabled: write.busy, action: save)
  }

  private func load() async {
    guard !fields.isEmpty else { return }
    failed = false
    do {
      let answer = try await session.get(path)
      if Task.isCancelled { return }
      if case .object(let entries) = answer["values"] {
        draft = entries.mapValues(\.text)
      }
      loaded = true
      onValues(draft)
    } catch is CancellationError {
      return
    } catch {
      failed = true
    }
  }

  private func save() {
    var next: [String: String] = [:]
    for field in fields {
      let key = field["key"].text
      let value = (draft[key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if !value.isEmpty { next[key] = value }
    }
    saved = false
    write.run(session, fallback: adminText("emailSignatures.details.saveError")) {
      try await session.put(path, ["values": next])
      saved = true
      onValues(next)
    }
  }
}

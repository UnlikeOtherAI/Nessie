import NessieUI
import SwiftUI

/// Which signature mail from a connected mailbox carries, and whose details agent replies use.
struct AdminAccountSignature: View {
  let session: AdminSession
  let accountID: String
  let address: String
  @StateObject var runner = AdminPersonalRunner()

  private var path: String { adminAccountsPath + "/" + adminSegment(accountID) + "/signature" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalHint(text: adminText("emailSignatures.mailbox.description"))
      AdminPersonalProblem(message: runner.error)
      AdminPersonalLoad(
        key: "mailbox-signature-\(runner.version)", failure: adminText("emailSignatures.mailbox.loadError"),
        load: { try await read() }
      ) { data in
        AdminSignatureSettings(
          session: session, settings: data["settings"], overview: data["overview"],
          people: data["people"].items, address: address, runner: runner
        ) { patch in
          runner.run(failure: adminText("emailSignatures.mailbox.saveError")) {
            _ = try await session.put(path, patch)
          }
        }
      }
    }
  }

  private func read() async throws -> ChatValue {
    let settings = try await session.get(path)
    let overview = try await session.get(adminSignaturePath)
    var people = ChatValue.array([])
    if session.viewer.isUOA {
      let roster = try? await session.get("/api/v1/identity/team/members")
      people = roster?["items"] ?? .array([])
    } else {
      people = (try? await session.get("/api/v1/identity/users")) ?? .array([])
    }
    return .object(["settings": settings, "overview": overview, "people": people])
  }
}

struct AdminSignatureSettings: View {
  let session: AdminSession
  let settings: ChatValue
  let overview: ChatValue
  let people: [ChatValue]
  let address: String
  @ObservedObject var runner: AdminPersonalRunner
  let change: ([String: Any]) -> Void
  @State var choosingPerson = false

  private var template: ChatValue { overview["template"] }
  private var configured: Bool { template != .null && adminSignatureConfigured(template) }
  private var active: Bool { configured && settings["enabled"].yes }
  private var editable: Bool { settings["canManage"] != .flag(false) }
  private var busy: Bool { runner.isBusy || !editable }
  private var agent: Bool { settings["agentIdentity"].text == "agent" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      source
      actions
      if active {
        identity
        preview
      }
    }
  }

  private var sourceWords: String {
    settings["source"].text == "company"
      ? adminText("emailSignatures.mailbox.followsCompany")
      : adminText("emailSignatures.mailbox.addressChoice")
  }

  private var source: some View {
    NessieSection {
      if configured {
        NessieSwitchRow(
          adminText("emailSignatures.mailbox.use"), detail: sourceWords,
          isOn: Binding(get: { settings["enabled"].yes }, set: { change(["enabled": $0]) })
        )
        .disabled(busy)
      } else {
        NessieListRow(
          sourceWords, subtitle: adminText("emailSignatures.mailbox.noTemplate"), titleLines: 3,
          subtitleLines: 4)
      }
    }
  }

  private var actions: some View {
    NessieButtonRow {
      if overview["canManage"].yes {
        NessieButton(adminText("emailSignatures.mailbox.editTemplate")) {
          session.open("/admin/email-addresses?tab=signature")
        }
      }
      if editable && settings["source"].text == "address" {
        NessieButton(adminText("emailSignatures.mailbox.resetToCompany")) {
          change(["enabled": NSNull()])
        }
        .disabled(busy)
      }
    }
    .nessiePageMargin()
  }

  private var contact: ChatValue? {
    let chosen = settings["contactUserId"].text
    return agent || chosen.isEmpty ? nil : people.first { personID($0) == chosen }
  }

  private func personID(_ person: ChatValue) -> String {
    session.viewer.isUOA ? person["userId"].text : person.id
  }

  private func personName(_ person: ChatValue) -> String {
    let name = person["displayName"].text
    if !name.isEmpty { return name }
    let email = person["email"].text
    return email.isEmpty ? adminText("settings.members.unnamed") : email
  }

  @ViewBuilder private var identity: some View {
    AdminPersonalHint(text: adminText("emailSignatures.mailbox.identityDescription"))
    NessieFormField(adminText("emailSignatures.mailbox.identityTitle")) {
      NessieSegmentedControl(
        adminText("emailSignatures.mailbox.identityTitle"),
        selection: Binding(get: { settings["agentIdentity"].text }, set: { change(["agentIdentity": $0]) }),
        options: [
          NessieOption("person", adminText("emailSignatures.mailbox.identityPerson")),
          NessieOption("agent", adminText("emailSignatures.mailbox.identityAgent"))
        ])
    }
    .disabled(busy)
    .nessiePageMargin()
    if agent && editable {
      AdminSignatureSubtitle(stored: settings["agentSubtitle"].text, busy: busy, change: change)
    }
    if !agent { personChoice }
  }

  @ViewBuilder private var personChoice: some View {
    let title = adminText("emailSignatures.mailbox.personLabel")
    let choices = people.filter { !personID($0).isEmpty }
    NessieSection {
      NessieListRow(
        title,
        subtitle: contact.map(personName) ?? adminText("emailSignatures.mailbox.personPlaceholder"),
        accessory: busy ? .none : .chevron
      ) { if !busy { choosingPerson = true } }
    }
    .nessieSelectSheet(
      title, isPresented: $choosingPerson,
      options: choices.map { NessieOption(personID($0), personName($0)) },
      selection: Binding<String?>(
        get: { settings["contactUserId"].text },
        set: { change(["contactUserId": adminPersonalValue($0)]) }),
      emptyTitle: adminText("emailSignatures.mailbox.personPlaceholder"))
    if let contact, editable {
      AdminPersonalHint(
        text: adminText("emailSignatures.mailbox.personDetailsHint", ["name": personName(contact)]))
      let fields = overview["fields"].items
      if fields.isEmpty {
        AdminPersonalHint(text: adminText("emailSignatures.details.noFields"))
      } else {
        AdminSignatureDetails(session: session, userID: personID(contact), fields: fields)
          .id(personID(contact))
      }
    }
  }

  @ViewBuilder private var preview: some View {
    NessieSectionHeader(adminText("emailSignatures.mailbox.previewTitle"))
    AdminPersonalHint(
      text: contact.map {
        adminText("emailSignatures.mailbox.previewPerson", ["name": personName($0)])
      } ?? adminText("emailSignatures.mailbox.previewAgent"))
    NessieValueRow(address, value: contact.map(personName) ?? subtitle)
    AdminSignaturePreview(template: template)
  }

  private var subtitle: String {
    let stored = settings["agentSubtitle"].text
    return stored.isEmpty ? adminText("emailSignatures.mailbox.subtitleDefault") : stored
  }
}

/// The line under an agent's name.
struct AdminSignatureSubtitle: View {
  let stored: String
  let busy: Bool
  let change: ([String: Any]) -> Void
  @State var value = ""
  @State var loaded = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(adminText("emailSignatures.mailbox.subtitleLabel")) {
        NessieTextField(adminText("emailSignatures.mailbox.subtitleDefault"), text: $value)
      }
      NessieButtonRow {
        NessieButton(adminText("emailSignatures.mailbox.subtitleSave")) {
          let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
          change(["agentSubtitle": adminPersonalValue(trimmed.isEmpty ? nil : String(trimmed.prefix(200)))])
        }
        .disabled(busy)
      }
    }
    .nessiePageMargin()
    .onAppear {
      guard !loaded else { return }
      loaded = true
      value = stored
    }
  }
}

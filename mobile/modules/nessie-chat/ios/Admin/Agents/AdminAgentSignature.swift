import NessieUI
import SwiftUI

/// How emails from one address sign off, and whose details an agent's own replies carry.
struct AdminAgentSignature: View {
  private static let base = "/api/v1/comms/email-signature"

  let session: AdminSession
  let mailbox: ChatValue
  @ObservedObject var actions: AdminAgentActions
  let save: ([String: Any]) -> Void
  @State private var subtitle: String?
  @State private var version = 0

  private var settings: ChatValue { mailbox["signature"] }
  private var signsAsAgent: Bool { settings["agentIdentity"].text != "person" }
  private var editable: Bool { settings["canManage"] != .flag(false) }
  private var idle: Bool { editable && actions.busy == nil }

  var body: some View {
    AdminAgentLoad(
      session: session, path: Self.base, version: version, failure: adminText("emailSignatures.mailbox.loadError")
    ) { answer in
      let overview = answer["data"]
      let template = overview["template"]
      let design = template["design"]
      let graphics = design["logo"] != .null || design["banner"] != .null
      let configured = !template["bodyMarkdown"].text.isEmpty || !design["smallPrint"].text.isEmpty || graphics
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        AdminAgentLine(adminText("emailSignatures.mailbox.description"))
        AdminAgentProblem(actions: actions)
        use(configured: configured, manages: overview["canManage"].yes)
        if configured, settings["enabled"].yes { identity(overview) }
      }
    }
  }

  @ViewBuilder private func use(configured: Bool, manages: Bool) -> some View {
    let ownChoice = settings["source"].text == "address"
    let source = ownChoice
      ? adminText("emailSignatures.mailbox.addressChoice") : adminText("emailSignatures.mailbox.followsCompany")
    NessieSection {
      if configured {
        NessieSwitchRow(
          adminText("emailSignatures.mailbox.use"), detail: source,
          isOn: Binding(get: { settings["enabled"].yes }, set: { save(["enabled": $0]) }),
          isBusy: actions.busy == "signature", lockedReason: editable ? nil : source)
      } else {
        NessieListRow(source, subtitle: adminText("emailSignatures.mailbox.noTemplate"))
      }
      if manages {
        NessieListRow(adminText("emailSignatures.mailbox.editTemplate"), leading: .icon(.pencil), accessory: .chevron) {
          session.open("/admin/email-addresses?tab=signature")
        }
      }
    }
    if editable, ownChoice {
      AdminAgentButton(adminText("emailSignatures.mailbox.resetToCompany"), enabled: idle) {
        save(["enabled": NSNull()])
      }
    }
  }

  @ViewBuilder private func identity(_ overview: ChatValue) -> some View {
    NessieSection(
      adminText("emailSignatures.mailbox.identityTitle"),
      footer: adminText("emailSignatures.mailbox.identityDescription")
    ) {
      NessieChoiceRow(
        adminText("emailSignatures.mailbox.identityPerson"), isSelected: !signsAsAgent,
        lockedReason: editable ? nil : adminText("agents.email.readOnly")
      ) { if signsAsAgent { save(["agentIdentity": "person"]) } }
      NessieChoiceRow(
        adminText("emailSignatures.mailbox.identityAgent"), isSelected: signsAsAgent,
        lockedReason: editable ? nil : adminText("agents.email.readOnly")
      ) { if !signsAsAgent { save(["agentIdentity": "agent"]) } }
    }
    if signsAsAgent {
      agentLine
      preview(overview, person: nil, values: agentValues)
    } else {
      people(overview)
    }
  }

  private var agentValues: [String: String] {
    let line = settings["agentSubtitle"].text
    let name = mailbox["displayName"].text
    return [
      "POSITION": line.isEmpty ? adminText("emailSignatures.mailbox.subtitleDefault") : line,
      "FULL_NAME": name.isEmpty ? adminText("emailSignatures.mailbox.agentFallbackName") : name,
    ]
  }

  @ViewBuilder private var agentLine: some View {
    let saved = settings["agentSubtitle"].text
    let words = Binding(get: { subtitle ?? saved }, set: { subtitle = $0 })
    if editable {
      AdminAgentField(
        adminText("emailSignatures.mailbox.subtitleLabel"), help: adminText("emailSignatures.mailbox.subtitleHint")
      ) { NessieTextField(adminText("emailSignatures.mailbox.subtitleDefault"), text: words) }
      if words.wrappedValue != saved {
        AdminAgentButton(adminText("emailSignatures.mailbox.subtitleSave"), variant: .primary, enabled: idle) {
          let next = words.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines)
          save(["agentSubtitle": next.isEmpty ? NSNull() as Any : next as Any])
        }
      }
    }
  }

  private func people(_ overview: ChatValue) -> some View {
    let path = session.viewer.isUOA ? "/api/v1/identity/team/members" : "/api/v1/identity/users"
    return AdminAgentLoad(session: session, path: path) { answer in
      let rows = session.viewer.isUOA ? answer["data"]["items"].items : answer["data"].items
      let options = rows.compactMap { row -> NessieOption<String>? in
        let id = session.viewer.isUOA ? row["userId"].text : row.id
        guard !id.isEmpty else { return nil }
        let name = AdminAgentPeople.name(row["displayName"].text, email: row["email"].text)
        return NessieOption(id, name ?? adminText("settings.members.unnamed"))
      }
      let person = options.first { $0.value == settings["contactUserId"].text }
      AdminAgentField(
        adminText("emailSignatures.mailbox.personLabel"),
        help: person == nil ? adminText("emailSignatures.mailbox.personMissing") : nil
      ) {
        NessieSelect(
          adminText("emailSignatures.mailbox.personPlaceholder"),
          selection: Binding(get: { person?.value }, set: { person in
            save(["contactUserId": person.map { $0 as Any } ?? NSNull()])
          }),
          options: options)
          .disabled(!idle)
      }
      if let person {
        let row = rows.first { (session.viewer.isUOA ? $0["userId"].text : $0.id) == person.value }
        details(overview, person: person, signedName: row?["displayName"].text ?? "")
      }
    }
  }

  /// `signedName` is the name an email carries; the title also covers a person who has none.
  private func details(
    _ overview: ChatValue, person: NessieOption<String>, signedName: String
  ) -> some View {
    let path = Self.base + "/values/" + AdminAgentPath.part(person.value)
    return AdminAgentLoad(
      session: session, path: path, version: version, failure: adminText("emailSignatures.details.loadError")
    ) { answer in
      let stored = answer["data"]["values"]
      if editable {
        AdminAgentSignatureDetails(
          session: session, path: path, name: person.title, fields: overview["fields"].items, stored: stored
        ) { version += 1 }
      }
      preview(overview, person: person.title, values: values(stored, name: signedName))
    }
  }

  private func values(_ stored: ChatValue, name: String) -> [String: String] {
    var values: [String: String] = [:]
    if case .object(let custom) = stored { values = custom.mapValues(\.text) }
    values["FULL_NAME"] = name
    return values
  }

  private func preview(_ overview: ChatValue, person: String?, values: [String: String]) -> some View {
    let shown = values.merging(["EMAIL": mailbox["address"].text]) { $1 }
    let words = person.map { adminText("emailSignatures.mailbox.previewPerson", ["name": $0]) }
      ?? adminText("emailSignatures.mailbox.previewAgent")
    return VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSectionHeader(adminText("emailSignatures.mailbox.previewTitle"))
      AdminAgentLine(words, role: .footnote)
      AdminAgentSignaturePreview(session: session, overview: overview, values: shown)
    }
  }
}

/// One person's own signature details, the same wherever their signature is used.
private struct AdminAgentSignatureDetails: View {
  let session: AdminSession
  let path: String
  let name: String
  let fields: [ChatValue]
  let stored: ChatValue
  let onSaved: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var typed: [String: String] = [:]
  @State private var saved = false

  var body: some View {
    AdminAgentLine(adminText("emailSignatures.mailbox.personDetailsHint", ["name": name]), role: .footnote)
    if fields.isEmpty { AdminAgentNote(adminText("emailSignatures.details.noFields")) }
    ForEach(fields, id: \.id) { field in
      let key = field["key"].text
      AdminAgentField(field["label"].text) {
        NessieTextField("", text: Binding(get: { typed[key] ?? stored[key].text }, set: { value in
          typed[key] = value
          saved = false
        }))
      }
    }
    AdminAgentProblem(actions: actions)
    if saved { AdminAgentNote(adminText("emailSignatures.details.saved"), tone: .success) }
    if !typed.isEmpty {
      AdminAgentButton(adminText("emailSignatures.details.save"), variant: .primary, busy: actions.busy != nil) {
        save()
      }
    }
  }

  private func save() {
    actions.run("details", session, fallback: adminText("emailSignatures.details.saveError")) {
      var values: [String: String] = [:]
      for field in fields {
        let key = field["key"].text
        let words = (typed[key] ?? stored[key].text).trimmingCharacters(in: .whitespacesAndNewlines)
        if !words.isEmpty { values[key] = words }
      }
      try await session.put(path, ["values": values])
      typed = [:]
      saved = true
      onSaved()
    }
  }
}

/// The company signature filled in with somebody's details. A line whose fields are all empty is left out.
private struct AdminAgentSignaturePreview: View {
  let session: AdminSession
  let overview: ChatValue
  let values: [String: String]

  var body: some View {
    let template = overview["template"]
    let design = template["design"]
    let words = filled(template["bodyMarkdown"].text)
    let small = filled(design["smallPrint"].text)
    NessieSection {
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        picture(design["logo"]["attachmentId"].text)
        if !words.isEmpty { AdminAgentMarkdown(words: words) }
        picture(design["banner"]["attachmentId"].text)
        if !small.isEmpty { AdminAgentLine(small, role: .footnote) }
      }
      .padding(.vertical, NessieSpace.s16)
    }
  }

  @ViewBuilder private func picture(_ attachment: String) -> some View {
    if !attachment.isEmpty {
      let published = overview["images"].items.first { $0["attachmentId"].text == attachment }?["imageId"].text ?? ""
      AdminAgentPhoto(
        session: session,
        path: published.isEmpty
          ? "/api/attachments/" + AdminAgentPath.part(attachment)
          : "/api/email-signature/images/" + AdminAgentPath.part(published))
        .nessiePageMargin()
    }
  }

  private func filled(_ markdown: String) -> String {
    guard let token = try? NSRegularExpression(pattern: #"\\?\{((?:\\?[A-Z0-9_]){1,64})\\?\}"#) else { return markdown }
    let lines = markdown.components(separatedBy: .newlines).compactMap { line -> String? in
      let whole = line as NSString
      let matches = token.matches(in: line, range: NSRange(location: 0, length: whole.length))
      guard !matches.isEmpty else { return line }
      var result = line
      var visible = false
      for match in matches.reversed() {
        let key = whole.substring(with: match.range(at: 1)).replacingOccurrences(of: "\\", with: "")
        let value = values[key] ?? ""
        if !value.trimmingCharacters(in: .whitespaces).isEmpty { visible = true }
        let plain = value.replacingOccurrences(
          of: #"([\\\[\]\(\)*_])"#, with: #"\\$1"#, options: .regularExpression)
        result = (result as NSString).replacingCharacters(in: match.range, with: plain)
      }
      return visible ? result : nil
    }
    return lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

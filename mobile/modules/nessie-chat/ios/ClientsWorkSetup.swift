import SwiftUI

struct WorkSetup: View {
  let api: ChatAPI
  let waiting: [ChatValue]
  let mailboxes: [ChatValue]
  let navigate: (String) -> Void
  @State private var web = false
  @State private var name = ""
  @State private var domain = ""
  @State private var mailbox = ""
  @State private var errorKey: String?
  @State private var saving: Task<Void, Never>?

  var body: some View {
    Text(workText("setup.guide.lead"))
    Section(workText("setup.guide.channel.title")) {
      Text(workText("setup.guide.channel.body"))
      ForEach(waiting, id: \.id) { endpoint in
        VStack(alignment: .leading) {
          Text(workText("setup.guide.channel.webWaiting", ["label":endpoint.label]))
          Button(workText("setup.guide.channel.webFinish")) { navigate("/comms/accounts/" + workSegment(endpoint.id)) }
        }
      }
      DisclosureGroup(workText("accounts.add.webAction"), isExpanded: $web) {
        TextField(workText("website.add.nameLabel"), text: $name)
        TextField(workText("website.add.domainLabel"), text: $domain)
          .autocorrectionDisabled().textInputAutocapitalization(.never).keyboardType(.URL)
        Text(workText("website.add.domainHelp")).font(.caption)
        Button(workText("website.add.create")) {
          let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
          var body = ["label":trimmed.isEmpty ? workText("website.add.namePlaceholder") : trimmed]
          let host = domain.trimmingCharacters(in: .whitespacesAndNewlines)
          if !host.isEmpty {
            let normalized = host.lowercased()
            guard normalized.count <= 253, normalized == "localhost" ||
              normalized.range(of: #"^(\*\.)?([a-z0-9-]+\.)+[a-z0-9-]+$"#, options: .regularExpression) != nil
            else { errorKey = "website.add.domainInvalid"; return }
            body["domain"] = normalized
          }
          connect("/api/v1/comms/website-chat", body: body, idKey: "endpointId", failure: "website.add.createError")
        }.disabled(name.count > 80)
      }
      if mailboxes.isEmpty {
        Text(workText("setup.guide.channel.mailboxFirst"))
        Button(workText("setup.guide.channel.companyConnections")) { navigate("/admin/connections") }
      } else {
        Picker(workText("accounts.add.mailboxLabel"), selection: $mailbox) {
          Text(workText("accounts.chooseMailbox")).tag("")
          ForEach(mailboxes, id: \.id) { row in
            Text(workText("accounts.add.mailboxOption", ["label":row.label, "address":row["address"].text])).tag(row.id)
          }
        }
        if let selected = mailboxes.first(where: { $0.id == mailbox }) {
          Text(selected["clientsOnly"].yes
            ? workText("connections.emailAddresses.wizard.restrictedClientsLead", ["address":selected["address"].text])
            : workText("accounts.enrollConsequence")).font(.caption)
          Button(workText("accounts.enroll")) {
            connect("/api/v1/comms/endpoints", body: ["mailboxConnectionId":mailbox], idKey: "id", failure: "accounts.enrollError")
          }
        }
      }
      Button(workText("setup.guide.channel.add")) { navigate("/comms/accounts") }
      if let errorKey { Text(workText(errorKey)).foregroundStyle(.red) }
      if saving != nil { ProgressView() }
    }
    .disabled(saving != nil)
    .onDisappear { saving?.cancel(); saving = nil }
    Section(workText("setup.guide.answer.title")) {
      Text(workText("setup.guide.answer.body"))
      Text(workText("setup.guide.answer.services"))
      Button(workText("setup.guide.answer.docs")) { navigate("/knowledge-base") }
      Button(workText("setup.guide.answer.replies")) { navigate("/comms/saved-replies") }
      Text(workText("setup.guide.answer.perChannel")).font(.caption)
    }
  }

  private func connect(_ path: String, body: [String: String], idKey: String, failure: String) {
    guard saving == nil else { return }
    errorKey = nil
    saving = Task { @MainActor in
      defer { saving = nil }
      do {
        let response = try await api.get(path, "POST", body)
        guard !Task.isCancelled, api.isActive else { return }
        let id = response[idKey].text
        guard !id.isEmpty else { errorKey = failure; return }
        navigate("/comms/accounts/" + workSegment(id))
      } catch { if !Task.isCancelled { errorKey = failure } }
    }
  }
}

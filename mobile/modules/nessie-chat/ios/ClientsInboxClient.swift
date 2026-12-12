import SwiftUI

struct ClientsInboxClient: View {
  @ObservedObject var api: ChatAPI
  let conversation: ChatValue
  let lastActive: Date?
  let epoch: Int
  let query: [String: String]
  let navigate: (String) -> Void
  let refresh: () async -> Void
  @State private var detail = ChatValue.null
  @State private var selected = ""
  @State private var assigning = ChatValue.null
  @State private var authority = ChatValue.null
  @State private var matchAction = ""
  @State private var snapshot = ChatValue.null
  @State private var openedIntent: [String: String]?
  @State private var stage = ChatValue.null
  @State private var contactGrant: ClientsGrant?
  @State private var stageGrant: ClientsGrant?
  @State private var error = ""
  @State private var busy = false
  private var summary: ChatValue { conversation["contact"] }
  private var grant: ClientsGrant { ClientsGrant(api) }
  private var intent: [String: String] { query.filter { ["assign", "review", "link", "create"].contains($0.key) } }
  private var contactReady: Bool { contactGrant == grant && detail["status"].text == "ready" }
  private var contact: ChatValue { contactReady ? detail["contact"] : summary }
  private var canAct: Bool { contactReady && contact["canAct"].yes && contact["teamId"].text == api.teamID }
  private var streams: [ChatValue] { conversation["streams"].items }
  private var eligible: [ChatValue] { streams.filter { ["email", "sms"].contains($0["provider"].text) } }
  private var stream: ChatValue { eligible.first { $0.id == selected } ?? eligible.first ?? .null }
  private var stagePath: String { "/api/v1/comms/conversations/" + inboxSegment(conversation.id) + "/lifecycle" }
  private var home: String { "/comms/customers/" + inboxSegment(summary.id) }

  var body: some View {
    Section(inboxText("crm.context.title")) {
      if summary == .null {
        Text(inboxText("crm.context.unknownSender"))
        if let lastActive { Text(inboxFormat("reader.lastActive", ["time": lastActive.formatted(.relative(presentation: .named))])).font(.caption) }
      }
      else {
        Text(contact.label).font(.headline)
        let link = contact["recordLink"]
        let key = link["key"]
        Button(inboxText("crm.context.open")) {
          if link["status"].text == "ready" {
            navigate("/comms/customers/" + inboxSegment(key["provider"].text) + "/" + inboxSegment(contact["teamId"].text)
              + "/" + inboxSegment(key["recordId"].text))
          } else { navigate(home) }
        }
        let providers = contact["providers"].items.filter { $0.text != conversation["provider"].text }
        if !providers.isEmpty {
          Text(inboxText("crm.context.alsoOn").replacingOccurrences(of: "{{channels}}",
            with: providers.map { inboxText("providers." + $0.text) }.formatted(.list(type: .and))))
        }
        if link == .null && canAct && authority != .null {
          Button(inboxText("crm.assignment.assign")) { matchAction = "link" }
          Button(inboxText("createPerson")) { matchAction = "create" }
        }
        if let lastSeen = lastActive {
          Text(inboxFormat("reader.lastActive", ["time": lastSeen.formatted(.relative(presentation: .named))])).font(.caption)
        }
        if link != .null {
          let provider = inboxText(key["provider"].text == "hubspot" ? "crm.settings.hubSpot" : "crm.settings.deepCrm")
          LabeledContent(inboxText("crm.contact.record"), value: link["status"].text == "ready" ? link["record"]["displayName"].text :
            (link["status"].text == "restricted" ? inboxText("crm.contact.restricted") :
              inboxText("crm.contact.unavailable").replacingOccurrences(of: "{{provider}}", with: provider)))
          if link["status"].text == "ready" {
            Text([link["record"]["companyLabel"].text, link["record"]["lifecycle"].text, provider].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption)
          }
        }
      }
    }.task(id: ClientsReadKey(grant: grant, query: intent.merging(["epoch": String(epoch)]) { _, epoch in epoch })) {
      if intent.isEmpty { openedIntent = nil }
      await readContact()
    }
    .sheet(isPresented: Binding(get: { !matchAction.isEmpty }, set: { if !$0 { matchAction = "" } })) {
      Group {
        if matchAction == "create" {
          ContactsRecordEditor(api: api, authority: authority, contact: contact, close: closeMatch)
        } else {
          ContactsMatch(api: api, contact: contact, authority: authority, identity: .null, action: matchAction, close: closeMatch)
        }
      }.opacity(canAct ? 1 : 0).disabled(!canAct).accessibilityHidden(!canAct)
    }
    .sheet(isPresented: Binding(get: { assigning != .null }, set: { if !$0 { assigning = .null } })) {
      ClientsInboxAssignment(api: api, contact: snapshot, identity: assigning, completed: { await refresh(); await readContact() })
        .opacity(canAct ? 1 : 0).disabled(!canAct).accessibilityHidden(!canAct)
    }
    Section(inboxText("crm.assignment.addresses")) {
      ForEach(streams, id: \.id) { stream in
        let identity = contact["identities"].items.first { $0.id == stream["identityId"].text }
        VStack(alignment: .leading) {
          Text(identity?["senderKey"].text ?? stream["customerAddress"].text)
          if let identity {
            let assignment = identity["assignment"]
            let label = assignment["status"].text == "ready" ? assignment["label"].text : ""
            Text(label.isEmpty ? inboxText(assignment == .null ? "crm.assignment.unassigned" :
              assignment["status"].text == "restricted" ? "crm.assignment.restricted" : "crm.assignment.unavailable") : label).font(.caption)
            if canAct {
              Button(inboxText(identity["assignment"] == .null ? "crm.assignment.assign" : "crm.assignment.change")) {
                snapshot = contact
                assigning = identity
              }
            }
          }
        }
      }
    }
    ForEach(contact["suggestions"].items, id: \.id) { suggestion in
      HStack {
        Text(suggestion["kind"].text == "merge"
          ? (suggestion["other"].id == summary.id ? suggestion["contact"].label : suggestion["other"].label)
          : suggestion["record"]["displayName"].text)
        Button(inboxText("crm.suggestions.review")) {
          matchAction = suggestion["kind"].text == "merge" ? "review:" + suggestion.id : "link"
        }.disabled(!canAct || !suggestion["canAct"].yes || authority == .null)
        if canAct && suggestion["canAct"].yes {
          Button(inboxText(suggestion["kind"].text == "merge" ? "crm.suggestions.notSame" : "crm.suggestions.notThem")) {
            Task {
              do {
                try await api.get("/api/v1/comms/contact-suggestions/" + inboxSegment(suggestion.id) + "/dismiss", "POST", ["dismiss": true])
                await readContact()
              } catch { self.error = error.localizedDescription }
            }
          }
        }
      }.buttonStyle(.borderless)
    }
    if !eligible.isEmpty {
      Section(inboxText("outbox.sales.title")) {
        if eligible.count > 1 {
          Picker(inboxText("outbox.sales.address"), selection: Binding(get: { stream.id }, set: { selected = $0 })) {
            ForEach(eligible, id: \.id) { Text($0["customerAddress"].text).tag($0.id) }
          }.disabled(busy)
        }
        if stageGrant == grant && stage["streamId"].text == stream.id && !stage["stages"].items.isEmpty {
          Picker(inboxText("outbox.sales.title"), selection: Binding(
            get: { stage["stage"].text }, set: { key in Task { await updateStage(key) } })) {
            if stage["stage"].text.isEmpty { Text("—").tag("") }
            ForEach(stage["stages"].items, id: \.self) { item in
              Text(stageLabel(item)).tag(item["key"].text)
            }
          }.disabled(busy)
        }
      }.task(id: ClientsReadKey(grant: grant, query: ["stream": stream.id, "epoch": String(epoch)])) { await readStage() }
    }
    if !error.isEmpty {
      Text(error).foregroundStyle(.red)
      Button(inboxText("tickets.retry")) { Task { error = ""; await readContact(); await readStage() } }
    }

  }

  private func stageLabel(_ item: ChatValue) -> String {
    let defaults = ["uncontacted": "Uncontacted", "cold": "Contacted · Cold", "prospect": "Prospect",
      "client": "Client", "rejected": "Rejected", "cancelled": "Cancelled", "other": "Other"]
    let key = item["key"].text
    return defaults[key] == item["label"].text ? inboxText("outbox.sales.marks." + key) : item["label"].text
  }

  private func closeMatch(_ path: String?) {
    matchAction = ""
    Task { await refresh(); await readContact() }
    if let path { navigate(path) }
  }
  @MainActor private func readContact() async {
    guard !summary.id.isEmpty else { return }
    let scope = grant
    do {
      let latest = try await api.get("/api/v1/comms/contacts/" + inboxSegment(summary.id))
      guard !Task.isCancelled, grant == scope, api.isActive else { return }
      guard latest["contact"]["teamId"].text == api.teamID else { detail = .null; authority = .null; return }
      let response = try await api.get("/api/v1/comms/crm-authorities")
      guard !Task.isCancelled, grant == scope, api.isActive else { return }
      detail = latest
      contactGrant = scope
      authority = response["authorities"].items.first { $0["teamId"].text == api.teamID } ?? .null
      if !intent.isEmpty, openedIntent != intent, canAct, authority != .null {
        openedIntent = intent
        if let identity = contact["identities"].items.first(where: { $0.id == query["assign"] }) {
          snapshot = contact
          assigning = identity
        } else if let suggestion = contact["suggestions"].items.first(where: { $0.id == query["review"] && $0["canAct"].yes }) {
          matchAction = suggestion["kind"].text == "merge" ? "review:" + suggestion.id : "link"
        } else if query["link"] == "1" { matchAction = "link" }
        else if query["create"] == "person" { matchAction = "create" }
      }
    }
    catch {
      guard !Task.isCancelled, grant == scope else { return }
      if inboxAccessLost(error) { detail = .null; authority = .null }
      self.error = error.localizedDescription
    }
  }
  @MainActor private func readStage() async {
    guard !stream.id.isEmpty else { return }
    let scope = grant
    do {
      let data = try await api.get(inboxPath(stagePath, ["streamId": stream.id]))
      guard !Task.isCancelled, grant == scope, api.isActive else { return }
      stage = data
      stageGrant = scope
    } catch {
      guard !Task.isCancelled, grant == scope else { return }
      if inboxAccessLost(error) { stage = .null; stageGrant = nil }
      self.error = error.localizedDescription
    }
  }
  @MainActor private func updateStage(_ key: String) async {
    guard !busy, stage["streamId"].text == stream.id else { return }
    busy = true
    defer { busy = false }
    do {
      try await api.get(stagePath, "PATCH", ["stage": key, "streamId": stream.id, "expectedGeneration": stage["generation"].count])
      error = ""
    } catch { self.error = error.localizedDescription }
    await readStage()
  }
}

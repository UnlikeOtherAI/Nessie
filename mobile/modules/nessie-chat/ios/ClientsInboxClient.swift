import SwiftUI

struct ClientsInboxClient: View {
  let api: ChatAPI
  let conversation: ChatValue
  let navigate: (String) -> Void
  @State private var detail = ChatValue.null
  @State private var selected = ""
  @State private var assigning = ChatValue.null
  @State private var snapshot = ChatValue.null
  @State private var stage = ChatValue.null
  @State private var error = ""
  @State private var busy = false
  private var summary: ChatValue { conversation["contact"] }
  private var contact: ChatValue { detail["status"].text == "ready" ? detail["contact"] : summary }
  private var streams: [ChatValue] { conversation["streams"].items }
  private var eligible: [ChatValue] { streams.filter { ["email", "sms"].contains($0["provider"].text) } }
  private var stream: ChatValue { eligible.first { $0.id == selected } ?? eligible.first ?? .null }
  private var stagePath: String { "/api/comms/conversations/" + inboxSegment(conversation.id) + "/lifecycle" }
  private var home: String { "/comms/customers/" + inboxSegment(summary.id) }

  var body: some View {
    Section(inboxText("crm.context.title")) {
      if summary == .null { Text(inboxText("crm.context.unknownSender")) }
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
        if link != .null {
          LabeledContent(inboxText("crm.contact.record"), value: link["status"].text == "ready" ? link["record"]["displayName"].text :
            (link["status"].text == "restricted" ? inboxText("crm.contact.restricted") :
              inboxText("crm.contact.unavailable").replacingOccurrences(of: "{{provider}}", with: key["provider"].text)))
        }
      }
    }.task(id: summary.id) { await readContact() }
    .sheet(isPresented: Binding(get: { assigning != .null }, set: { if !$0 { assigning = .null } })) {
      ClientsInboxAssignment(api: api, contact: snapshot, identity: assigning, completed: { await readContact() })
    }
    Section(inboxText("crm.assignment.addresses")) {
      ForEach(streams, id: \.id) { stream in
        let identity = contact["identities"].items.first { $0.id == stream["identityId"].text }
        VStack(alignment: .leading) {
          Text(identity?["senderKey"].text ?? stream["customerAddress"].text)
          if let identity {
            if !identity["assignment"]["label"].text.isEmpty {
              Text(identity["assignment"]["label"].text).font(.caption)
            }
            if contact["canAct"].yes {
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
          navigate(inboxPath(home, suggestion["kind"].text == "merge" ? ["review": suggestion.id] : ["link": "1"]))
        }
        if suggestion["canAct"].yes {
          Button(inboxText(suggestion["kind"].text == "merge" ? "crm.suggestions.notSame" : "crm.suggestions.notThem")) {
            Task {
              do {
                try await api.get("/api/comms/contact-suggestions/" + inboxSegment(suggestion.id) + "/dismiss", "POST", ["dismiss": true])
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
        if stage["streamId"].text == stream.id && !stage["stages"].items.isEmpty {
          Picker(inboxText("outbox.sales.title"), selection: Binding(
            get: { stage["stage"].text }, set: { key in Task { await updateStage(key) } })) {
            if stage["stage"].text.isEmpty { Text("—").tag("") }
            ForEach(stage["stages"].items, id: \.self) { item in
              Text(item["label"].text).tag(item["key"].text)
            }
          }.disabled(busy)
        }
      }.task(id: stream.id) { await readStage() }
    }
    if !error.isEmpty {
      Text(error).foregroundStyle(.red)
      Button(inboxText("tickets.retry")) { Task { error = ""; await readContact(); await readStage() } }
    }

  }

  @MainActor private func readContact() async {
    guard !summary.id.isEmpty else { return }
    do { detail = try await api.get("/api/comms/contacts/" + inboxSegment(summary.id)) }
    catch { if !Task.isCancelled { self.error = error.localizedDescription } }
  }
  @MainActor private func readStage() async {
    guard !stream.id.isEmpty else { return }
    do {
      let data = try await api.get(inboxPath(stagePath, ["streamId": stream.id]))
      try Task.checkCancellation()
      stage = data
    } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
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

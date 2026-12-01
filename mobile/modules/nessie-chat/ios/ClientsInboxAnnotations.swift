import SwiftUI

func inboxFormat(_ key: String, _ values: [String: String]) -> String {
  var result = inboxText(key)
  for (name, value) in values { result = result.replacingOccurrences(of: "{{" + name + "}}", with: value) }
  return result
}

struct ClientsInboxAnnotations: View {
  let api: ChatAPI
  let base: String
  let message: ChatValue
  let contact: ChatValue
  let services: [ChatValue]
  let records: ChatValue
  let suggestions: [ChatValue]
  let navigate: (String) -> Void
  let reload: () async -> Void
  @State private var error = ""
  @State private var busy = false

  var body: some View {
    if records["flaggedMessageIds"].items.contains(.string(message.id)) {
      Label(inboxText("records.flagged"), systemImage: "exclamationmark.triangle")
    }
    ForEach(services.filter { $0["inboundMessageId"].text == message.id }, id: \.self) { item in
      let activity = item["activity"]
      Button {
        navigate(inboxPath("/comms/accounts/" + inboxSegment(activity["endpointId"].text) + "/activity",
          ["thread": activity["threadId"].text]))
      } label: {
        Label(item["serviceName"].text + " · " + inboxText("services.request.status." + item["status"].text),
          systemImage: "arrow.up.right")
      }.buttonStyle(.borderless)
    }
    ForEach(records["records"].items.filter { $0["inboundMessageId"].text == message.id }, id: \.id) { item in
      VStack(alignment: .leading) {
        Text(description(item))
        Text(inboxText("records.status." + item["status"].text)).font(.caption)
        if item["status"].text == "awaiting_approval" && !item["approvalId"].text.isEmpty && item["canDecide"].yes
          && (item["value"]["kind"].text != "follow_up" || !item["proposal"]["assigneeName"].text.isEmpty) {
          HStack {
            Button(inboxText("records.approve")) { decide(item, "approved") }
            Button(inboxText("records.cancel")) { decide(item, "rejected") }
          }.buttonStyle(.borderless).disabled(busy)
        }
      }
    }
    ForEach(suggestions.filter { $0["messageId"].text == message.id && $0["status"].text != "cancelled" }, id: \.id) { item in
      ClientsInboxSuggestion(api: api, item: item, contact: contact, reload: reload)
    }
    if !error.isEmpty { Text(error).foregroundStyle(.red) }
  }

  private func description(_ item: ChatValue) -> String {
    let value = item["value"]
    let proposal = item["proposal"]
    let phase = item["status"].text == "applied" ? "done" : "proposed"
    let name = proposal["clientLabel"].text.isEmpty ? inboxText("records.thisClient") : proposal["clientLabel"].text
    switch value["kind"].text {
    case "stage":
      if phase == "proposed", !proposal["currentStage"].text.isEmpty {
        return inboxFormat("records.stageFrom", ["client": name, "from": proposal["currentStage"].text, "to": value["stage"].text])
      }
      return inboxFormat("records.stage." + phase, ["client": name, "stage": value["stage"].text])
    case "follow_up":
      return inboxFormat("records.followUp." + phase, ["client": name, "title": value["title"].text,
        "assignee": proposal["assigneeName"].text, "date": value["dueDate"].text])
    case "outcome": return inboxFormat("records.outcome", ["outcome": inboxText("records.outcomes." + value["outcome"].text)])
    case "notify": return inboxFormat("records.notify", ["reason": inboxText("records.notifyReasons." + value["reason"].text)])
    case "return_at": return inboxFormat(item["status"].text == "woke" ? "records.returned" : "records.returnAt",
      ["time": inboxDate(value["at"].text)?.formatted() ?? value["at"].text])
    default: return inboxText("records.note")
    }
  }
  private func decide(_ item: ChatValue, _ resolution: String) {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        try await api.get("/api/approvals/" + inboxSegment(item["approvalId"].text) + "/resolve", "POST",
          ["resolution": resolution])
        error = ""
      } catch { self.error = error.localizedDescription }
      await reload()
    }
  }
}

private struct ClientsInboxSuggestion: View {
  let api: ChatAPI
  let item: ChatValue
  let contact: ChatValue
  let reload: () async -> Void
  @State private var picking = false
  @State private var name = ""
  @State private var confirmation = ChatValue.null
  @State private var error = ""
  @State private var busy = false
  var body: some View {
    let label = item["displayName"].text
    let current = confirmation == .null ? item["confirmation"] : confirmation
    VStack(alignment: .leading) {
      if item["status"].text == "created" { Text(inboxFormat("crmSuggestions.added", ["name": label])) }
      else if item["status"].text == "unknown" { Text(inboxFormat("crmSuggestions.notConfirmed", ["name": label])) }
      else {
        Text(label)
        if current != .null {
          Text(current["message"].text)
          Button(inboxText("crmSuggestions.confirm")) { act("confirm", continuation: current["continuation"].text) }
        } else if item["actionReason"].text == "needs_target" {
          Button(inboxText("crmSuggestions.someoneElse")) { picking = true }
            .sheet(isPresented: $picking) {
              ClientsInboxAssignment(api: api, contact: contact == .null ? .object(["teamId": .string(api.teamID)]) : contact,
                identity: .null, completed: {}, suggestion: item, choose: { target in act("create", target: target) })
            }
        } else if item["canAct"].yes {
          if item["actionReason"].text == "needs_name" { TextField(inboxText("crmSuggestions.nameLabel"), text: $name) }
          Button(item["targetDisplayName"].text.isEmpty ? inboxText("crmSuggestions.add") :
            inboxFormat("crmSuggestions.addTo", ["name": item["targetDisplayName"].text])) { act("create") }
            .disabled(item["actionReason"].text == "needs_name" && name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        if item["canCancel"].yes {
          Button(inboxFormat("crmSuggestions.dismiss", ["name": label])) { act("cancel") }
        }
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red) }
    }.buttonStyle(.borderless).disabled(busy)
  }
  private func act(_ action: String, continuation: String = "", target: [String: String]? = nil) {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      let confirm = action == "confirm"
      var body: [String: Any] = confirm ? ["continuation": continuation, "confirmed": true] : ["action": action]
      body["target"] = target
      if action == "create" && item["kind"].text == "person" {
        body["name"] = item["actionReason"].text == "needs_name" ? name : item["displayName"].text
      }
      do {
        let result = try await api.get("/api/comms/crm-suggestions/" + inboxSegment(item.id)
          + (confirm ? "/confirm" : "/decision"), "POST", body)
        confirmation = result["state"].text == "confirmation" ? result : .null
        await reload()
      } catch { self.error = error.localizedDescription }
    }
  }
}

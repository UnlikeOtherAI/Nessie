import SwiftUI

struct ClientsInboxReader: View {
  let api: ChatAPI
  let id: String
  let client: Bool
  let query: [String: String]
  let navigate: (String) -> Void
  @Environment(\.scenePhase) private var phase
  @State private var contextEpoch = 0
  @State private var readGeneration = UUID()
  @State private var detail = ChatValue.null
  @State private var endpoints: [ChatValue] = []
  @State private var firstDeliveries: [String: String] = [:]
  @State private var people: [ChatValue] = []
  @State private var earlier: [ChatValue] = []
  @State private var cursor = ""
  @State private var tickets: [ChatValue] = []
  @State private var ticketAnchor: String?
  @State private var error = ""
  @State private var busy = false
  @State private var seen = ""
  @State private var services: [ChatValue] = []
  @State private var records = ChatValue.null
  @State private var suggestions = ChatValue.null
  @State private var outreach = ChatValue.null
  @State private var outbox = ChatValue.null
  var base: String { "/api/comms/conversations/" + inboxSegment(id) }
  var conversation: ChatValue { detail["conversation"] }
  var permissions: ChatValue { conversation["permissions"] }
  var translation: ChatValue { detail["translation"] }
  private var messages: [ChatValue] {
    let latest = detail["messages"].items
    let ids = Set(latest.map(\.id))
    return earlier.filter { !ids.contains($0.id) } + latest
  }

  var body: some View {
    List {
      if !error.isEmpty {
        Text(error).foregroundStyle(.red)
        Button(inboxText("tickets.retry")) { Task { await reload() } }
      }
      if conversation == .null && error.isEmpty { ProgressView() }
      if conversation != .null {
        if client {
          ClientsInboxClient(api: api, conversation: conversation, lastActive: lastActive, epoch: contextEpoch, query: query, navigate: navigate, refresh: { await reload() })
        } else {
          header
          ForEach(endpoints.filter { endpoint in
            firstDeliveries[endpoint.id] != nil
          }, id: \.id) { endpoint in
            ClientsInboxFirstDelivery(api: api, endpoint: endpoint, state: firstDeliveries[endpoint.id] ?? "",
              navigate: navigate, refresh: { await reload() })
          }
          Section {
            if !cursor.isEmpty {
              Button(inboxText("reader.earlierMessages")) { Task { await loadEarlier() } }.disabled(busy)
            }
            if messages.isEmpty { Text(inboxText("reader.noMessages")) }
            ForEach(messages, id: \.id) { message in
              ClientsInboxMessage(api: api, base: base, message: message,
                provider: conversation["streams"].items.first { $0.id == message["streamId"].text }?["provider"].text ?? conversation["provider"].text,
                translation: translation)
                .contextMenu { actions(message) }
              ClientsInboxAnnotations(api: api, base: base, message: message, contact: conversation["contact"], services: services, records: records,
                suggestions: suggestions["suggestions"].items, navigate: navigate, reload: { await reload() })
            }
          }
        }
      }
    }
    .navigationTitle(client ? inboxText("reader.customerDetails") :
      (conversation["customerLabel"].text.isEmpty ? inboxText("reader.title") : conversation["customerLabel"].text))
    .safeAreaInset(edge: .bottom) {
      if !client && conversation != .null && (permissions["canNote"].yes || permissions["canReply"].yes) {
        ClientsInboxComposer(api: api, detail: detail, endpoints: endpoints, messages: messages,
          navigate: navigate, refresh: { await reload() })
      }
    }
    .modifier(ClientsInboxLive(api: api, key: id, interval: 10, refresh: { if !busy { await reload() } }))
    .refreshable { await reload() }
    .sheet(isPresented: Binding(get: { ticketAnchor != nil }, set: { if !$0 { ticketAnchor = nil } })) {
      ClientsInboxTicket(api: api, base: base, anchor: ticketAnchor ?? "", close: {
        ticketAnchor = nil
        Task { await reload() }
      })
    }
  }

  @ViewBuilder private var header: some View {
    Section {
      Text(conversation["topic"].text).font(.headline)
      if let lastActive { Text(inboxFormat("reader.lastActive", ["time": lastActive.formatted(.relative(presentation: .named))])).font(.caption) }
      Text([inboxText("providers." + conversation["provider"].text),
        endpoints.first { $0.id == conversation["endpointId"].text }?.label ?? ""].filter { !$0.isEmpty }.joined(separator: " · "))
      let personal = conversation["audience"].text == "personal"
      let holder = conversation["assignedUserId"].text
      let agent = conversation["automation"]
      let takeover = ["on", "working", "paused_by_agent", "paused_limit"].contains(agent["state"].text)
      if personal { Label(inboxText("audience.onlyYou"), systemImage: "lock") }
      else {
        let label = holder.isEmpty ? inboxText("reader.unassigned") : conversation["assignedUserLabel"].text
        if permissions["canAssign"].yes || permissions["canClaim"].yes && holder.isEmpty {
          Menu {
            if permissions["canClaim"].yes && holder != api.userID && (holder.isEmpty || permissions["canAssign"].yes) {
              Button(inboxText(takeover && holder.isEmpty ? "agentLine.takeOver" : "reader.assignToMe")) {
                if holder.isEmpty { mutate(base + "/claim", "POST", revision) }
                else { patch("assignedUserId", api.userID) }
              }
            }
            if permissions["canAssign"].yes {
              ForEach(people, id: \.id) { person in
                Button(person.label) { patch("assignedUserId", person.id) }.disabled(person.id == holder)
              }
              Button(inboxText("reader.unassigned")) { patch("assignedUserId", NSNull()) }.disabled(holder.isEmpty)
            }
          } label: { Label(label, systemImage: "person.crop.circle") }.disabled(busy)
        } else { Label(label, systemImage: "person.crop.circle") }
      }
      let state = conversation["state"].text
      if permissions["canUpdateState"].yes && !["resolved", "closed_inactivity"].contains(state) {
        Menu(inboxText("states." + state)) {
          Button(inboxText("reader.resolve")) { patch("state", "resolved") }
          if state != "waiting_on_customer" {
            Button(inboxText("states.waiting_on_customer")) { patch("state", "waiting_on_customer") }
          }
        }.disabled(busy || !conversation["oldestNeedsReplyAt"].text.isEmpty)
        if !conversation["oldestNeedsReplyAt"].text.isEmpty { Text(inboxText("reader.replyFirst")).font(.caption) }
      } else { Text(inboxText("states." + state)) }
      if !["", "off"].contains(agent["state"].text) {
        Text(inboxAgentStatus(agent, email: conversation["provider"].text == "email")).font(.subheadline)
      }
      if agent["state"].text == "awaiting_approval" && conversation["provider"].text == "email" {
        ClientsInboxMailApproval(api: api, base: base, refresh: { await reload() })
      }
      if agent["state"].text == "paused_authority" {
        Button(inboxText("agentLine.openChannel")) { navigate("/comms/accounts/" + inboxSegment(conversation["endpointId"].text)) }
      }
      if agent["canResume"].yes {
        Button(inboxText(conversation["provider"].text == "email" ? "agentLine.emailResume" : "agentLine.resume")) {
          mutate(base + "/automation/resume", "POST", revision)
        }.disabled(busy)
      }
      if !agent["activity"]["threadId"].text.isEmpty {
        Button(inboxText("agentLine.activity")) {
          navigate(inboxPath("/comms/accounts/" + inboxSegment(conversation["endpointId"].text) + "/activity",
            ["thread": agent["activity"]["threadId"].text]))
        }
      }
      Button(inboxText("reader.customerDetails")) {
        navigate(inboxPath("/comms/conversations/" + inboxSegment(id) + "/client", query))
      }
      if translation["available"].yes && !translation["targetLanguage"].text.isEmpty {
        Button(inboxText(translation["active"].yes ? "translation.showOriginalConversation" : "translation.translateConversation")) {
          mutate(base + "/translation", "PATCH", ["mode": translation["active"].yes ? "original" : "translate",
            "targetLanguage": translation["targetLanguage"].text])
        }.disabled(busy)
      }
      if !outreach.id.isEmpty { Button(outreach.label) { navigate("/comms/outreach/batches/" + inboxSegment(outreach.id)) } }
      if outbox["sent"]["conversationId"].text == id && !outbox["requestTitle"].text.isEmpty {
        Button(outbox["requestTitle"].text) { navigate("/comms/outbox/" + inboxSegment(outbox.id) + "?view=sent") }
      }
      if suggestions["reviewStatus"].text == "deferred" {
        Text(inboxText("crmSuggestions.checkDeferred"))
        Button(inboxText("crmSuggestions.retry")) { mutate(base + "/crm-suggestions/retry", "POST", [:]) }
      }
      if permissions["canNote"].yes { Button(inboxText("tickets.create")) { ticketAnchor = "" } }
      ForEach(tickets, id: \.self) { ticket in
        if !ticket["projectId"].text.isEmpty {
          Button(ticket["title"].text) {
            navigate(inboxPath("/projects/" + inboxSegment(ticket["projectId"].text) + "/board", ["task": ticket["taskId"].text]))
          }
        } else { Text(ticket["title"].text) }
      }
    }
  }

  @ViewBuilder private func actions(_ message: ChatValue) -> some View {
    let disposition = message["replyDisposition"].text
    if permissions["canUpdateState"].yes && message["kind"].text == "inbound"
      && ["needs_reply", "no_reply_needed"].contains(disposition) {
      Button(inboxText(disposition == "needs_reply" ? "reader.noReplyNeeded" : "timeline.needsReply")) {
        mutate("/api/comms/messages/" + inboxSegment(message.id) + "/no-reply-needed",
          disposition == "needs_reply" ? "POST" : "DELETE", revision)
      }
    }
    if !message["deletedByCustomer"].yes && permissions["canNote"].yes {
      Button(inboxText("tickets.createFromMessage")) { ticketAnchor = message.id }
    }
    if permissions["canManage"].yes && message["attachments"].items.contains(where: { $0["fetch"].text == "failed" }) {
      Button(inboxText("attachments.retry")) {
        mutate("/api/comms/messages/" + inboxSegment(message.id) + "/attachments/retry", "POST", [:])
      }
    }
  }

  private var lastActive: Date? {
    let latest = conversation["latestMessage"]
    let sightings = messages.filter { $0["kind"].text == "inbound" }.map { $0["occurredAt"].text }
      + [latest["kind"].text == "inbound" ? latest["occurredAt"].text : "", conversation["contact"]["lastSeenAt"].text]
    return sightings.compactMap(inboxDate).max()
  }
  private var revision: [String: Any] { ["expectedRevision": conversation["revision"].count] }
  private func patch(_ key: String, _ value: Any) {
    var body = revision
    body[key] = value
    mutate(base, "PATCH", body)
  }
  private func mutate(_ path: String, _ method: String, _ body: [String: Any]) {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do { try await api.get(path, method, body); await reload() }
      catch { await reload(); self.error = error.localizedDescription }
    }
  }
  @MainActor private func reload() async {
    let generation = UUID()
    readGeneration = generation
    do {
      let value: ChatValue
      do { value = try await api.get(base) }
      catch {
        if !Task.isCancelled { detail = .null; earlier = []; cursor = ""; people = []; tickets = [] }
        throw error
      }
      try Task.checkCancellation()
      guard generation == readGeneration else { return }
      detail = value
      if client { contextEpoch += 1 }
      error = ""
      if earlier.isEmpty { cursor = value["nextMessagesCursor"].text }
      if !client {
        endpoints = try await api.get("/api/comms/endpoints")["endpoints"].items
        var first: [String: String] = [:]
        for endpoint in endpoints where ["email", "sms"].contains(endpoint["provider"].text) && endpoint["canReply"].yes && conversation["streams"].items.contains(where: { $0["endpointId"].text == endpoint.id }) {
          do {
            let state = try ClientsInboxFirstDelivery.reconcile(api: api, id: id, endpoint: endpoint, messages: messages)
            if !state.isEmpty { first[endpoint.id] = state }
          } catch { self.error = error.localizedDescription }
        }
        firstDeliveries = first
        if permissions["canAssign"].yes {
          people = try await api.get(inboxPath("/api/comms/assignees", ["conversationId": id]))["assignees"].items
        }
        tickets = try await api.get(base + "/tickets")["tickets"].items
        async let servicePage = api.get(base + "/service-requests")
        async let recordPage = api.get(base + "/records")
        async let outreachPage = api.get(inboxPath("/api/comms/outreach/batches", ["conversationId": id]))
        async let outboxPage = api.get(inboxPath("/api/comms/outbox/items", ["conversationId": id]))
        services = (try? await servicePage)?["requests"].items ?? []
        records = (try? await recordPage) ?? .null
        outreach = (try? await outreachPage)?["rows"].items.first ?? .null
        outbox = (try? await outboxPage)?["items"].items.first ?? .null
        if conversation["audience"].text != "personal" {
          suggestions = try await api.get(base + "/crm-suggestions")
        }
        if phase == .active, !Task.isCancelled, permissions["canReply"].yes, let inbound = messages.last(where: { $0["kind"].text == "inbound" }),
          seen != inbound.id, let stream = conversation["streams"].items.first(where: { $0.id == inbound["streamId"].text }),
          ["facebook", "instagram"].contains(stream["provider"].text) {
          if (try? await api.get(base + "/seen", "POST", ["messageId": inbound.id])) != nil { seen = inbound.id }
        }
      }
    } catch {
      if !Task.isCancelled { self.error = error.localizedDescription }
    }
  }
  @MainActor private func loadEarlier() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let page = try await api.get(inboxPath(base + "/messages", ["before": cursor]))
      let ids = Set(earlier.map(\.id))
      earlier = page["messages"].items.filter { !ids.contains($0.id) } + earlier
      cursor = page["nextCursor"].text
    } catch { self.error = error.localizedDescription }
  }
}

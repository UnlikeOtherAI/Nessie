import NessieUI
import SwiftUI

struct ClientsInboxReader: View {
  @ObservedObject var api: ChatAPI
  let id: String
  let client: Bool
  let query: [String: String]
  let navigate: (String) -> Void
  @Environment(\.scenePhase) private var phase
  @State private var contextEpoch = 0
  @State private var readGeneration = UUID()
  @State private var detail = ChatValue.null
  @State private var transcriptGrant: ClientsGrant?
  @State private var contextGrant: ClientsGrant?
  @State private var contextRequest = UUID()
  @State private var context: [String: ChatValue] = [:]
  @State private var contextErrors: [String: String] = [:]
  @State private var firstDeliveries: [String: String] = [:]
  @State private var earlier: [ChatValue] = []
  @State private var earlierCursors: [String] = []
  @State private var cursor = ""
  @State private var ticketAnchor: String?
  @State private var error = ""
  @State private var busy = false
  @State private var seen = ""
  private var grant: ClientsGrant { ClientsGrant(api) }
  private var admitted: Bool { transcriptGrant == grant && api.isActive }
  private var endpoints: [ChatValue] { contextValue("endpoints")["endpoints"].items }
  /// Who can answer now comes first (`presence-order.ts`); each group keeps the order it arrived in.
  private var people: [ChatValue] {
    let everyone = contextValue("assignees")["assignees"].items
    return ["online", "away", "offline"].flatMap { state in everyone.filter { presence($0.id) == state } }
  }
  private func presence(_ userID: String) -> String {
    let known = contextValue("presence")["users"].items.first { $0["userId"].text == userID }?["state"].text
    return ["online", "away"].first { $0 == known } ?? "offline"
  }
  private var tickets: [ChatValue] { contextValue("tickets")["tickets"].items }
  private var services: [ChatValue] { contextValue("service-requests")["requests"].items }
  private var records: ChatValue { contextValue("records") }
  private var suggestions: ChatValue { contextValue("crm-suggestions") }
  private var outreach: ChatValue { contextValue("outreach")["rows"].items.first ?? .null }
  private var outbox: ChatValue { contextValue("outbox")["items"].items.first ?? .null }
  var base: String { "/api/v1/comms/conversations/" + inboxSegment(id) }
  var conversation: ChatValue { detail["conversation"] }
  var permissions: ChatValue { conversation["permissions"] }
  var translation: ChatValue { detail["translation"] }
  private func contextValue(_ key: String) -> ChatValue {
    contextGrant == grant ? context[key] ?? .null : .null
  }

  private struct ContextKey: Equatable {
    let grant: ClientsGrant?
    let epoch: Int
    let personal: Bool
    let canAssign: Bool
    let streams: [String]
    let foreground: Bool
  }

  private var contextKey: ContextKey {
    ContextKey(grant: admitted && !client && conversation != .null ? grant : nil, epoch: contextEpoch,
      personal: conversation["audience"].text == "personal", canAssign: permissions["canAssign"].yes,
      streams: conversation["streams"].items.map { $0["endpointId"].text }, foreground: phase == .active)
  }
  private var messages: [ChatValue] {
    let latest = detail["messages"].items
    let ids = Set(latest.map(\.id))
    return earlier.filter { !ids.contains($0.id) } + latest
  }

  var body: some View {
    ClientsInboxTimeline(newest: client ? nil : messages.last?.id) {
      if !error.isEmpty {
        Text(error).foregroundStyle(.red)
        Button(inboxText("tickets.retry")) { Task { await reload() } }
      }
      if (!admitted || conversation == .null) && error.isEmpty { ProgressView() }
      if conversation != .null {
        Group {
          if client {
            ClientsInboxClient(api: api, conversation: conversation, lastActive: lastActive, epoch: contextEpoch, query: query, navigate: navigate, refresh: { await reload() })
          } else {
            transcript
          }
        }.opacity(admitted ? 1 : 0).disabled(!admitted).accessibilityHidden(!admitted)
      }
    }
    .navigationTitle(client ? inboxText("reader.customerDetails") :
      (!admitted || conversation == .null ? inboxText("reader.title")
        : inboxCustomerName(conversation["customerLabel"].text, provider: conversation["provider"].text)))
    .safeAreaInset(edge: .bottom) {
      if !client && conversation != .null && (permissions["canNote"].yes || permissions["canReply"].yes) {
        ClientsInboxComposer(api: api, detail: detail, endpoints: endpoints, messages: messages,
          navigate: navigate, refresh: { await reload() })
          .opacity(admitted ? 1 : 0).disabled(!admitted).accessibilityHidden(!admitted)
      }
    }
    .modifier(ClientsInboxLive(api: api, key: id, interval: 10, refresh: { await readTranscript() }))
    .task(id: contextKey) {
      guard let revision = contextKey.grant else { return }
      while !Task.isCancelled && phase == .active {
        await readContext(revision)
        do { try await Task.sleep(for: .seconds(60)) } catch { return }
      }
    }
    .refreshable { await reload() }
    .sheet(isPresented: Binding(get: { ticketAnchor != nil }, set: { if !$0 { ticketAnchor = nil } })) {
      ClientsInboxTicket(api: api, base: base, anchor: ticketAnchor ?? "", close: {
        ticketAnchor = nil
        Task { await reload() }
      }).disabled(!admitted)
    }
  }

  @ViewBuilder private var transcript: some View {
    header
    if let problem = contextErrors.sorted(by: { $0.key < $1.key }).first?.value {
      Text(problem).foregroundStyle(.red)
      Button(inboxText("tickets.retry")) { contextEpoch += 1 }
    }
    ForEach(endpoints.filter { firstDeliveries[$0.id] != nil }, id: \.id) { endpoint in
      ClientsInboxFirstDelivery(api: api, endpoint: endpoint, state: firstDeliveries[endpoint.id] ?? "",
        navigate: navigate, refresh: { await reload() })
    }
    Section {
      if !cursor.isEmpty {
        Button(inboxText("reader.earlierMessages")) { Task { await loadEarlier() } }.disabled(busy)
      }
      if messages.isEmpty { Text(inboxText("reader.noMessages")) }
      ForEach(Array(messages.enumerated()), id: \.element.id) { index, message in
        if let day = inboxDayOpening(message, after: index > 0 ? messages[index - 1] : nil) {
          NessieTranscriptDivider(day).listRowSeparator(.hidden)
        }
        ClientsInboxMessage(api: api, base: base, message: message,
          provider: conversation["streams"].items.first { $0.id == message["streamId"].text }?["provider"].text ?? conversation["provider"].text,
          translation: translation, customer: conversation["customerLabel"].text, navigate: navigate,
          retryFiles: permissions["canManage"].yes ? {
            mutate("/api/v1/comms/messages/" + inboxSegment(message.id) + "/attachments/retry", "POST", [:])
          } : nil)
          .contextMenu { actions(message) }
        ClientsInboxAnnotations(api: api, base: base, message: message, contact: conversation["contact"], services: services, records: records,
          suggestions: suggestions["suggestions"].items, navigate: navigate, reload: { await reload() })
      }
    }
  }

  @ViewBuilder private var header: some View {
    Section {
      Text(conversation["topic"].text).font(.headline)
      if let lastActive { Text(inboxFormat("reader.lastActive", ["time": lastActive.formatted(.relative(presentation: .named))])).font(.caption) }
      Text(inboxVia(conversation, endpoints: endpoints))
      let wait = inboxWait(conversation["oldestNeedsReplyAt"].text)
      if !wait.isEmpty { Text(inboxFormat("reader.waitingFor", ["wait": wait])).font(.caption) }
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
                Button { patch("assignedUserId", person.id) } label: {
                  Text(person.label)
                  Text(inboxText("dashboard.members.status." + presence(person.id)))
                }.disabled(person.id == holder)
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
        }.accessibilityLabel(inboxText("reader.stateMenu"))
          .accessibilityValue(inboxText("states." + state))
          .disabled(busy || !conversation["oldestNeedsReplyAt"].text.isEmpty)
        if !conversation["oldestNeedsReplyAt"].text.isEmpty { Text(inboxText("reader.replyFirst")).font(.caption) }
      } else { Text(inboxText("states." + state)) }
      if !["", "off"].contains(agent["state"].text) {
        Text(inboxAgentStatus(agent, email: conversation["provider"].text == "email")).font(.subheadline)
      }
      if agent["state"].text == "awaiting_approval" && conversation["provider"].text == "email" {
        ClientsInboxMailApproval(api: api, base: base, refresh: { await reload() })
      }
      if agent["state"].text == "paused_authority"
        || (conversation["provider"].text == "email" && !["", "off"].contains(agent["state"].text)) {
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
      ClientsInboxCopyLink(api: api, conversationID: id)
      Button(inboxText("reader.customerDetails")) {
        navigate(inboxPath("/comms/conversations/" + inboxSegment(id) + "/client", query))
      }
      if translation["available"].yes && !translation["targetLanguage"].text.isEmpty {
        Button(inboxText(translation["active"].yes ? "translation.showOriginalConversation" : "translation.translateConversation")) {
          mutate(base + "/translation", "PATCH", ["mode": translation["active"].yes ? "original" : "translate",
            "targetLanguage": translation["targetLanguage"].text])
        }.disabled(busy)
      }
      if !outreach.id.isEmpty { Button(inboxText("doorways.sentIn") + " " + outreach["name"].text) { navigate("/comms/outreach/batches/" + inboxSegment(outreach.id)) } }
      if outbox["sent"]["conversationId"].text == id && !outbox["requestTitle"].text.isEmpty {
        Button(inboxFormat("doorway.sentFrom", ["request": outbox["requestTitle"].text])) { navigate("/comms/outbox/" + inboxSegment(outbox.id) + "?view=sent") }
      }
      if suggestions["reviewStatus"].text == "deferred" {
        Text(inboxText("crmSuggestions.checkDeferred"))
        Button(inboxText("crmSuggestions.retry")) { mutate(base + "/crm-suggestions/retry", "POST", [:]) }
      }
      if permissions["canNote"].yes { Button(inboxText("tickets.create")) { ticketAnchor = "" } }
      ClientsInboxTicketLinks(tickets: tickets, hidden: contextValue("tickets")["hidden"].count, navigate: navigate)
    }
  }

  @ViewBuilder private func actions(_ message: ChatValue) -> some View {
    let disposition = message["replyDisposition"].text
    if permissions["canUpdateState"].yes && message["kind"].text == "inbound"
      && ["needs_reply", "no_reply_needed"].contains(disposition) {
      Button(inboxText(disposition == "needs_reply" ? "reader.noReplyNeeded" : "timeline.needsReply")) {
        mutate("/api/v1/comms/messages/" + inboxSegment(message.id) + "/no-reply-needed",
          disposition == "needs_reply" ? "POST" : "DELETE", revision)
      }
    }
    if !message["deletedByCustomer"].yes && permissions["canNote"].yes {
      Button(inboxText("tickets.createFromMessage")) { ticketAnchor = message.id }
    }
    if permissions["canManage"].yes && message["attachments"].items.contains(where: { $0["fetch"].text == "failed" }) {
      Button(inboxText("attachments.retry")) {
        mutate("/api/v1/comms/messages/" + inboxSegment(message.id) + "/attachments/retry", "POST", [:])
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
    guard admitted && !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do { try await api.get(path, method, body); await reload() }
      catch {
        await reload()
        let changed = (error as? ChatFailure)?.status == 409
        self.error = inboxReason(error, fallback: changed ? "agentLine.changed" : "tickets.retry")
      }
    }
  }
  @MainActor private func reload() async {
    await readTranscript()
    guard !Task.isCancelled, admitted else { return }
    contextEpoch += 1
  }

  @MainActor private func readTranscript() async {
    let revision = grant
    let generation = UUID()
    readGeneration = generation
    do {
      let value = try await api.get(base, forceNetwork: true)
      guard !Task.isCancelled, generation == readGeneration, grant == revision, api.isActive else { return }
      let changed = value != detail
      if transcriptGrant != revision {
        earlier = []
        earlierCursors = []
        seen = ""
        contextEpoch += 1
      } else if changed {
        contextEpoch += 1
      }
      detail = value
      transcriptGrant = revision
      error = ""
      if earlier.isEmpty { cursor = value["nextMessagesCursor"].text }
      if !earlierCursors.isEmpty {
        await refreshEarlierPages(revision: revision, generation: generation)
      }
      if !client {
        reconcileFirstDeliveries()
        if phase == .active, permissions["canReply"].yes, let inbound = messages.last(where: { $0["kind"].text == "inbound" }),
           seen != inbound.id, let stream = conversation["streams"].items.first(where: { $0.id == inbound["streamId"].text }),
           ["facebook", "instagram"].contains(stream["provider"].text) {
          if (try? await api.get(base + "/seen", "POST", ["messageId": inbound.id])) != nil,
             generation == readGeneration, grant == revision { seen = inbound.id }
        }
      }
    } catch {
      guard !Task.isCancelled, generation == readGeneration, grant == revision else { return }
      if inboxAccessLost(error) {
        detail = .null; earlier = []; earlierCursors = []; cursor = ""; context = [:]; contextErrors = [:]; ticketAnchor = nil
        transcriptGrant = revision
      }
      self.error = inboxReason(error)
    }
  }

  @MainActor private func readContext(_ revision: ClientsGrant) async {
    guard admitted, grant == revision else { return }
    let request = UUID()
    contextRequest = request
    if contextGrant != revision {
      context = [:]; contextErrors = [:]; contextGrant = revision
    }
    var paths = ["endpoints": "/api/v1/comms/endpoints",
      "tickets": base + "/tickets", "service-requests": base + "/service-requests", "records": base + "/records",
      "outreach": inboxPath("/api/v1/comms/outreach/batches", ["conversationId": id]),
      "outbox": inboxPath("/api/v1/comms/outbox/items", ["conversationId": id])]
    if permissions["canAssign"].yes {
      paths["assignees"] = inboxPath("/api/v1/comms/assignees", ["conversationId": id])
      paths["presence"] = "/api/v1/identity/presence"
    } else { context["assignees"] = nil; contextErrors["assignees"] = nil }
    if conversation["audience"].text != "personal" {
      paths["crm-suggestions"] = base + "/crm-suggestions"
    } else { context["crm-suggestions"] = nil; contextErrors["crm-suggestions"] = nil }
    await withTaskGroup(of: (String, Result<ChatValue, Error>).self) { group in
      for (key, path) in paths {
        group.addTask { [api] in
          do { return (key, .success(try await api.get(path, forceNetwork: true))) }
          catch { return (key, .failure(error)) }
        }
      }
      for await (key, result) in group {
        guard !Task.isCancelled, contextRequest == request, admitted, grant == revision else { return }
        switch result {
        case .success(let value):
          context[key] = value
          contextErrors[key] = nil
        case .failure(let error):
          context[key] = nil
          let optional = ["service-requests", "records", "outreach", "outbox"].contains(key)
          // Without presence the picker still works; everyone reads as offline, as on the web.
          contextErrors[key] = key == "presence" || optional && inboxAccessLost(error) ? nil : inboxReason(error)
        }
        if key == "endpoints" { reconcileFirstDeliveries() }
      }
    }
  }

  @MainActor private func reconcileFirstDeliveries() {
    var first: [String: String] = [:]
    contextErrors["first-delivery"] = nil
    for endpoint in endpoints where ["email", "sms"].contains(endpoint["provider"].text) && endpoint["canReply"].yes
      && conversation["streams"].items.contains(where: { $0["endpointId"].text == endpoint.id }) {
      do {
        let state = try ClientsInboxFirstDelivery.reconcile(api: api, id: id, endpoint: endpoint, messages: messages)
        if !state.isEmpty { first[endpoint.id] = state }
      } catch { contextErrors["first-delivery"] = inboxReason(error) }
    }
    firstDeliveries = first
  }

  @MainActor private func refreshEarlierPages(revision: ClientsGrant, generation: UUID) async {
    var rebuilt: [ChatValue] = []
    var seen: Set<String> = []
    for pageCursor in earlierCursors {
      guard !Task.isCancelled, generation == readGeneration, grant == revision, api.isActive else { return }
      guard let page = try? await api.get(inboxPath(base + "/messages", ["before": pageCursor]), forceNetwork: true)
      else { return }
      for item in page["messages"].items where !item.id.isEmpty && seen.insert(item.id).inserted {
        rebuilt.append(item)
      }
    }
    guard generation == readGeneration, grant == revision else { return }
    rebuilt.sort { $0["occurredAt"].text < $1["occurredAt"].text }
    if rebuilt != earlier { earlier = rebuilt }
  }

  @MainActor private func loadEarlier() async {
    guard admitted && !busy else { return }
    let revision = grant
    let before = cursor
    busy = true
    defer { busy = false }
    do {
      let page = try await api.get(inboxPath(base + "/messages", ["before": before]))
      guard grant == revision, admitted, cursor == before, conversation != .null else { return }
      if !before.isEmpty && !earlierCursors.contains(before) { earlierCursors.append(before) }
      let ids = Set(earlier.map(\.id))
      earlier = page["messages"].items.filter { !ids.contains($0.id) } + earlier
      cursor = page["nextCursor"].text
    } catch { if grant == revision && admitted { self.error = inboxReason(error) } }
  }
}

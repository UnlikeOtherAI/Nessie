import SwiftUI

struct ClientsInboxSender: View {
  @ObservedObject var api: ChatAPI
  let id: String
  let sender: String
  let query: [String: String]
  let navigate: (String) -> Void
  @State private var page = ChatValue.null
  @State private var admittedGrant: ClientsGrant?
  @State private var messages: [ChatValue] = []
  @State private var sources: [String: ChatValue] = [:]
  @State private var cursor = ""
  @State private var activityMessages: [ChatValue] = []
  @State private var activityCursors: [String: String] = [:]
  private var timeline: [ChatValue] {
    (messages + activityMessages).sorted { (time($0), $0.id) < (time($1), $1.id) }
  }
  private func time(_ message: ChatValue) -> String {
    message["occurredAt"].text.isEmpty ? message["createdAt"].text : message["occurredAt"].text
  }
  @State private var selected: [String] = []
  @State private var busy = false
  @State private var error = ""
  @State private var receipt: InboxSendReceipt?
  @State private var requestKey = UUID()
  @State private var pending: [String: Any]?
  @State private var endpoints: [ChatValue] = []
  private var base: String { "/api/v1/comms/conversations/" + inboxSegment(id) + "/sender" }
  private var admitted: Bool { admittedGrant == ClientsGrant(api) && api.isActive }
  private var draft: ChatComposerDraft { api.drafts.composer(channel: "clients:sender:" + sender, thread: query["endpoint"]) }
  /// The ticked emails are kept beside the instructions, so leaving the screen loses neither.
  private var ticks: ChatComposerDraft {
    api.drafts.composer(channel: "clients:sender:" + sender, thread: "ticks:" + (query["endpoint"] ?? ""))
  }
  private var target: ChatValue? {
    let targets = page["replyTargets"].items
    if let first = selected.first, let message = messages.first(where: { $0.id == first }),
      let stream = sources[message["conversationId"].text]?["streams"].items.first(where: { $0.id == message["streamId"].text }) {
      return targets.first { $0["endpointId"].text == stream["endpointId"].text }
    }
    if let endpoint = query["endpoint"] { return targets.first { $0["endpointId"].text == endpoint } }
    return targets.first { $0["endpointId"].text == page["sources"].items.first?["endpointId"].text } ?? targets.first
  }
  var body: some View {
    @Bindable var writing = draft
    ClientsInboxTimeline(newest: timeline.last?.id) {
      if (!admitted || page == .null) && error.isEmpty { ProgressView() }
      if admitted && (!cursor.isEmpty || !activityCursors.isEmpty) {
        Button(inboxText("reader.earlierMessages")) { Task { await read(more: true) } }.disabled(busy)
      }
      ForEach(admitted ? timeline : [], id: \.id) { message in
        if message["conversationId"].text.isEmpty {
          if let activity = page["activities"].items.first(where: { $0["threadId"].text == message["threadId"].text }) {
            if message["restricted"].yes { Text(L("Restricted message")) }
            else if message["deletedAt"] != .null { Text(L("Message deleted")) }
            else {
              let plan = ChatCards.plan(message)
              if !ChatCards.replacesText(plan) {
                Text(chatMessageText(message)).textSelection(.enabled)
              }
              ChatCards(channel: .object(["id": activity["channelId"]]), api: api, message: message,
                plan: plan, navigate: navigate, runChanged: { Task { await read() } })
            }
          }
        } else {
          sourceMessage(message)
        }
      }
      ForEach(admitted ? page["activities"].items : [], id: \.self) { activity in
        Button(inboxText("agentLine.activity")) {
          navigate("/channels/" + inboxSegment(activity["channelId"].text) + "/threads/" + inboxSegment(activity["threadId"].text))
        }
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red); Button(inboxText("tickets.retry")) { Task { await read() } } }
    }
    .task { endpoints = (try? await api.get("/api/v1/comms/endpoints"))?["endpoints"].items ?? [] }
    .navigationTitle((admitted ? page["sources"].items.first.map {
      inboxCustomerName($0["customerLabel"].text, provider: $0["provider"].text) } : nil) ?? inboxText("reader.title"))
    .refreshable { await read() }
    .modifier(ClientsInboxLive(api: api, key: sender, interval: 10, refresh: { await read() }))
    .onAppear { restore() }
    .onChange(of: selected) { _, ids in ticks.text = ids.joined(separator: ",") }
    .safeAreaInset(edge: .bottom) {
      if page != .null {
        VStack(alignment: .leading) {
          if pending != nil {
            Text(draft.text).lineLimit(3)
            if !busy { Text(inboxText("sender.retryHelp")).font(.caption) }
            Button(inboxText("sender.retry")) { Task { await request(.null) } }.disabled(busy)
          } else if let target {
            Text(inboxText("sender.askAgent").replacingOccurrences(of: "{{agent}}", with: target["agent"]["name"].text))
            Text(inboxText(selected.isEmpty ? "sender.all" : "sender.selected")
              .replacingOccurrences(of: "{{count}}", with: String(selected.isEmpty ? page["emailCount"].count : selected.count)))
              .font(.caption)
            if !selected.isEmpty {
              Button(inboxText("sender.clear")) { selected.removeAll(); requestKey = UUID() }.disabled(busy)
            }
            TextField(inboxText("sender.instructions"), text: $writing.text, axis: .vertical)
              .textFieldStyle(.roundedBorder).disabled(busy || pending != nil)
            Button(inboxText(pending == nil ? "sender.prepare" : "sender.retry")) { Task { await request(target) } }
              .disabled(busy || receipt == nil || writing.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          } else {
            Text(inboxText("sender.noAgent")).font(.footnote)
            if let endpoint = page["sources"].items.first?["endpointId"].text, !endpoint.isEmpty {
              Button(inboxText("navigation.settings")) { navigate("/comms/accounts/" + inboxSegment(endpoint)) }
            }
          }
        }.padding().background(.regularMaterial)
          .opacity(admitted ? 1 : 0).disabled(!admitted).accessibilityHidden(!admitted)
      }
    }
  }
  @ViewBuilder private func sourceMessage(_ message: ChatValue) -> some View {
    let conversation = sources[message["conversationId"].text] ?? .null
    let stream = conversation["streams"].items.first { $0.id == message["streamId"].text }
    VStack(alignment: .leading, spacing: 8) {
      if message["kind"].text == "inbound" && !message["deletedByCustomer"].yes && conversation["permissions"]["canNote"].yes {
        Toggle(stream?["subject"].text ?? conversation["topic"].text, isOn: Binding(
          get: { selected.contains(message.id) }, set: { checked in
            selected.removeAll { $0 == message.id }
            if checked { selected.append(message.id) }
            requestKey = UUID()
          })).disabled(busy || pending != nil || (selected.count >= 200 && !selected.contains(message.id)))
      } else { Text(conversation["topic"].text).font(.caption) }
      if let mailbox = endpoints.first(where: { $0.id == stream?["endpointId"].text })?["address"].text {
        Text(mailbox).font(.caption).foregroundStyle(.secondary)
      }
      ClientsInboxMessage(api: api, base: "/api/v1/comms/conversations/" + inboxSegment(conversation.id),
        message: message, provider: stream?["provider"].text ?? conversation["provider"].text, translation: .null,
        customer: conversation["customerLabel"].text, navigate: navigate)
      Button(inboxText("sender.openConversation")) {
        var next = query
        next.removeValue(forKey: "sender")
        navigate(inboxPath("/comms/conversations/" + inboxSegment(conversation.id), next))
      }.buttonStyle(.borderless)
    }
  }

  @MainActor private func read(more: Bool = false) async {
    guard !busy, !more || admitted else { return }
    let grant = ClientsGrant(api)
    if !admitted {
      messages = []; activityMessages = []; sources = [:]; cursor = ""; activityCursors = [:]
    }
    busy = true
    defer { busy = false }
    var args = ["identityId": sender]
    args["endpointId"] = query["endpoint"]
    if more { args["before"] = cursor }
    do {
      if more && cursor.isEmpty { try await readActivities(more: true); return }
      let count = more ? 0 : messages.count
      var unique = [String: ChatValue]()
      var nextSources = more ? sources : [:]
      if more { for message in messages { unique[message.id] = message } }
      var following = ""
      var first = true
      var visited = Set<String>()
      repeat {
        let result = try await api.get(inboxPath(base, args))
        guard !Task.isCancelled, ClientsGrant(api) == grant, api.isActive else { return }
        if first && !more { page = result }
        first = false
        for source in result["sources"].items { nextSources[source.id] = source }
        for message in result["messages"].items { unique[message.id] = message }
        following = result["nextCursor"].text
        args["before"] = following
      } while (unique.count < count || !more && selected.contains { unique[$0] == nil })
        && !following.isEmpty && visited.insert(following).inserted
      sources = nextSources
      messages = unique.values.sorted { ($0["occurredAt"].text, $0.id) < ($1["occurredAt"].text, $1.id) }
      cursor = following
      admittedGrant = grant
      if !more && pending == nil { selected.removeAll { unique[$0] == nil } }
      try await readActivities(more: more)
      error = ""
    } catch {
      guard !Task.isCancelled, ClientsGrant(api) == grant else { return }
      if inboxAccessLost(error) { page = .null; messages = []; activityMessages = []; sources = [:]; cursor = ""; activityCursors = [:] }
      self.error = inboxReason(error)
    }
  }
  @MainActor private func readActivities(more: Bool) async throws {
    let grant = ClientsGrant(api)
    var unique: [String: ChatValue] = [:]
    var nextCursors: [String: String] = [:]
    for activity in page["activities"].items {
      let thread = activity["threadId"].text
      let old = activityMessages.filter { $0["threadId"].text == thread }
      var collected = more ? Dictionary(uniqueKeysWithValues: old.map { ($0.id, $0) }) : [:]
      var before = more ? activityCursors[thread] : nil
      var visited = Set<String>()
      if !more || before != nil {
        repeat {
          let result = try await ChatTranscriptPage.read(api, thread: thread, root: nil, before: before)
          guard !Task.isCancelled, ClientsGrant(api) == grant, api.isActive else { return }
          for item in result.messages where item["role"].text != "system" { collected[item.id] = item }
          before = result.cursor
        } while !more && collected.count < old.count && before.map({ visited.insert($0).inserted }) == true
      }
      nextCursors[thread] = before
      unique.merge(collected) { _, fresh in fresh }
    }
    activityCursors = nextCursors
    activityMessages = Array(unique.values)
  }
  private func restore() {
    do {
      let store = try InboxSendReceipt(api, lane: "sender", id: [id, sender, query["endpoint"] ?? ""].joined(separator: "/"))
      if let saved = try store.read() {
        draft.text = saved.body["content"] as? String ?? ""
        selected = (saved.body["selection"] as? [String: Any])?["messageIds"] as? [String] ?? []
        pending = saved.body
      } else if selected.isEmpty {
        selected = ticks.text.split(separator: ",").map(String.init)
      }
      receipt = store
    } catch { self.error = inboxReason(error) }
  }

  @MainActor private func request(_ target: ChatValue) async {
    guard admitted, !busy, let receipt else { return }
    busy = true
    var selection: [String: Any] = ["kind": selected.isEmpty ? "all" : "selected"]
    if !selected.isEmpty { selection["messageIds"] = selected }
    var body: [String: Any] = ["clientMessageId": requestKey.uuidString, "agentEndpointId": target["endpointId"].text,
      "content": draft.text, "selection": selection]
    body["endpointId"] = query["endpoint"]
    body = pending ?? body
    do {
      try receipt.save(body, lane: "sender")
      pending = body
      try await api.get(inboxPath(base + "/request", ["identityId": sender]), "POST", pending)
      try receipt.clear()
      draft.clear()
      ticks.clear()
      selected.removeAll()
      pending = nil
      requestKey = UUID()
      busy = false
      await read()
    } catch {
      self.error = inboxReason(error)
      if let failure = error as? ChatFailure, (400..<500).contains(failure.status ?? 0) {
        do { try receipt.clear(); pending = nil; requestKey = UUID() } catch { self.error = inboxReason(error) }
      }
      busy = false
    }
  }
}

import SwiftUI

func inboxText(_ key: String) -> String { localizedText(key, table: "ClientsInbox") }

func inboxSegment(_ value: String) -> String {
  ClientsLink.segment(value)
}

func inboxPath(_ path: String, _ query: [String: String]) -> String {
  let fields = query.keys.sorted().compactMap { key -> String? in
    guard let value = query[key], !value.isEmpty else { return nil }
    return inboxSegment(key) + "=" + inboxSegment(value)
  }
  return fields.isEmpty ? path : path + "?" + fields.joined(separator: "&")
}

private enum InboxDateFormatter {
  static let lock = NSLock()
  static let fractional: ISO8601DateFormatter = {
    let format = ISO8601DateFormatter()
    format.formatOptions.insert(.withFractionalSeconds)
    return format
  }()
  static let plain = ISO8601DateFormatter()
}

func inboxDate(_ raw: String) -> Date? {
  guard !raw.isEmpty else { return nil }
  return InboxDateFormatter.lock.withLock {
    InboxDateFormatter.fractional.date(from: raw) ?? InboxDateFormatter.plain.date(from: raw)
  }
}

struct ClientsInboxPage: View {
  let api: ChatAPI
  let route: String
  let navigate: (String) -> Void

  var body: some View {
    let location = URLComponents(string: route)
    let parts = (location?.path ?? "").split(separator: "/")
    let query = (location?.queryItems ?? []).reduce(into: [String: String]()) {
      $0[$1.name] = $1.value
    }
    Group {
      if parts.count >= 3, parts[1] == "conversations" {
        let id = String(parts[2])
        if let sender = query["sender"], !sender.isEmpty, parts.last != "client" {
          ClientsInboxSender(api: api, id: id, sender: sender, query: query, navigate: navigate)
            .id([sender, query["endpoint"] ?? ""])
        } else {
          ClientsInboxReader(api: api, id: id, client: parts.last == "client", query: query, navigate: navigate)
        }
      } else {
        ClientsInboxQueue(api: api, query: query, navigate: navigate)
      }
    }
    .id(location?.path)
  }
}

private struct ClientsInboxQueue: View {
  @ObservedObject var api: ChatAPI
  let query: [String: String]
  let navigate: (String) -> Void
  @AppStorage("clients.inbox.order") private var sort = "waiting"
  @State private var rows: [ChatValue] = []
  @State private var endpoints: [ChatValue]?
  @State private var cursor = ""
  @State private var search = ""
  @State private var composing = false
  @State private var request = UUID()
  @State private var endpointRequest = UUID()
  @State private var loading = false
  @State private var error = ""
  @State private var endpointError = ""
  @State private var endpointErrorGrant: ClientsGrant?
  @State private var loaded = false
  @State private var rowsKey: String?
  @State private var rowsGrant: ClientsGrant?
  @State private var endpointGrant: ClientsGrant?
  private let states = ["open", "all", "needs_reply", "waiting_on_customer", "needs_routing", "snoozed", "resolved", "closed_inactivity"]
  private let views = ["all", "mine", "assigned", "unassigned"]
  private var state: String { states.contains(query["state"] ?? "") ? query["state"]! : "open" }
  private var view: String { views.contains(query["view"] ?? "") ? query["view"]! : "all" }
  private var grant: ClientsGrant { ClientsGrant(api) }
  private var key: String { inboxPath(sort, query) }
  private var current: Bool { rowsKey == key && rowsGrant == grant }
  private var currentEndpoints: [ChatValue]? { endpointGrant == grant ? endpoints : nil }
  private var account: ChatValue? { currentEndpoints?.first { $0.id == query["endpoint"] } }
  private var senders: [ChatValue] {
    (currentEndpoints ?? []).filter { $0["canReply"].yes && ["sms", "email"].contains($0["provider"].text)
      && (query["endpoint"] == nil || $0.id == query["endpoint"]) }
  }

  var body: some View {
    List {
      HStack {
        Image(systemName: "magnifyingglass").accessibilityHidden(true)
        TextField(inboxText("search.placeholder"), text: $search).submitLabel(.search)
          .onSubmit { filter("search", search.trimmingCharacters(in: .whitespacesAndNewlines)) }
        if !senders.isEmpty {
          Button { composing = true } label: { Image(systemName: "square.and.pencil").frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
            .accessibilityLabel(inboxText("newMessage")).buttonStyle(.borderless)
        }
      }
      controls
      if let account {
        Button(inboxText("queue.channelSettings")) { navigate("/comms/accounts/" + inboxSegment(account.id)) }
        if account["canSync"].yes {
          Button(inboxText("sync.action")) {
            Task {
              do {
                try await api.get("/api/v1/comms/endpoints/" + inboxSegment(account.id) + "/sync", "POST", ["history": false])
                await load()
              } catch { self.error = error.localizedDescription }
            }
          }
        }
      }
      if current && !error.isEmpty {
        Text(error).foregroundStyle(.red)
        Button(inboxText("tickets.retry")) { Task { await refresh() } }
      }
      if endpointErrorGrant == grant && !endpointError.isEmpty {
        Text(endpointError).foregroundStyle(.red)
        Button(inboxText("tickets.retry")) { Task { await loadEndpoints() } }
      }
      if !current || loading { ProgressView() }
      if current && loaded && rows.isEmpty {
        Text(inboxText(currentEndpoints?.isEmpty == true ? "queue.noChannels" : query.isEmpty ? "queue.nothingWaiting" : "queue.empty"))
        if currentEndpoints?.isEmpty == true { Button(inboxText("queue.noChannelsAction")) { navigate("/comms/accounts") } }
      }
      ForEach(current ? rows : [], id: \.id) { row in
        Button {
          var target = query
          target["sender"] = row["senderIdentityId"].text
          navigate(inboxPath("/comms/conversations/" + inboxSegment(row.id), target))
        } label: {
          VStack(alignment: .leading, spacing: 4) {
            HStack {
              Text(row["customerLabel"].text).fontWeight(row["unreadCount"].count > 0 ? .bold : .medium)
              Spacer()
              if let date = inboxDate(row["latestMessageAt"].text) { Text(date, style: .relative).font(.caption) }
              Image(systemName: "chevron.right").font(.caption)
            }
            Text(row["conversationCount"].count > 1 ? inboxFormat("sender.conversations", ["count": String(row["conversationCount"].count)]) : row["topic"].text).lineLimit(1)
            let latest = row["latestMessage"]
            ClientsInboxReceipt(delivery: row["latestDelivery"], provider: row["provider"].text, sent: latest["occurredAt"].text)
            if !latest["attachment"].text.isEmpty { Label(inboxText("attachments." + latest["attachment"].text), systemImage: "paperclip") }
            else if !latest["preview"].text.isEmpty { Text(latest["preview"].text).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
            if row["unreadCount"].count > 0 {
              Text(inboxFormat("queue.unread", ["count": String(row["unreadCount"].count)])).font(.caption).bold()
            }
            Text([inboxText("states." + row["state"].text), row["assignedUserLabel"].text,
                  row["lifecycle"]["label"].text].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption)
          }
        }.buttonStyle(.plain)
      }
      if current && !cursor.isEmpty { Button(inboxText("queue.more")) { Task { await load(more: true) } }.disabled(loading) }
    }
    .navigationTitle(inboxText("views.label"))
    .refreshable { await refresh() }
    .onChange(of: query["search"], initial: true) { _, value in search = value ?? "" }
    .modifier(ClientsInboxLive(api: api, key: key, interval: 15, refresh: { await refresh() }))
    .sheet(isPresented: $composing) {
      let authorized = endpointGrant == grant
      ClientsInboxNew(api: api, senders: authorized ? senders : endpoints ?? [], navigate: navigate)
        .opacity(authorized ? 1 : 0).disabled(!authorized).accessibilityHidden(!authorized)
    }
  }

  @ViewBuilder private var controls: some View {
    HStack {
      Menu(inboxText("views." + view)) {
        ForEach(views, id: \.self) { item in Button(inboxText("views." + item)) { filter("view", item) } }
      }
      Spacer()
      Menu(inboxText(stateKey(state))) {
        ForEach(states, id: \.self) { item in Button(inboxText(stateKey(item))) { filter("state", item == "open" ? nil : item) } }
      }
      Spacer()
      Menu(inboxText("sort." + sort)) {
        ForEach(["waiting", "newest", "oldest"], id: \.self) { item in Button(inboxText("sort." + item)) { sort = item } }
      }.accessibilityLabel(inboxText("sort.label")).accessibilityValue(inboxText("sort." + sort))
    }.buttonStyle(.borderless)
    if let endpoints = currentEndpoints, endpoints.count > 1 {
      Menu(account?.label ?? inboxText("reader.replyAccount")) {
        Button(inboxText("views.all")) { filter("endpoint", nil) }
        ForEach(endpoints, id: \.id) { endpoint in Button(endpoint.label) { filter("endpoint", endpoint.id) } }
      }
    }
    Toggle(inboxText("filters.unreplied"), isOn: Binding(get: { query["unreplied"] == "true" },
      set: { filter("unreplied", $0 ? "true" : nil) }))
    ForEach(["endpoint", "team", "assignee", "contact", "stage", "lifecycle", "search"], id: \.self) { key in
      if let value = query[key], !value.isEmpty {
        let first = current ? rows.first : nil
        let labels = ["endpoint": account?.label ?? inboxText("chips.accountUnknown"),
          "assignee": first?["assignedUserLabel"].text.nonempty ?? inboxText("chips.assigneeUnknown"),
          "contact": first?["customerLabel"].text.nonempty ?? inboxText("chips.contactUnknown"),
          "stage": first?["lifecycle"]["label"].text.nonempty ?? inboxText("chips.stageUnknown"),
          "lifecycle": first?["lifecycle"]["label"].text.nonempty ?? inboxText("chips.stageUnknown"),
          "search": value, "team": api.teams.first { $0.id == value }?.label ?? inboxText("chips.teamUnknown")]
        let label = labels[key] ?? value
        Button { filter(key, nil) } label: { Label(label, systemImage: "xmark.circle") }
          .accessibilityLabel(inboxFormat("chips.remove", ["label": label]))
      }
    }
  }

  private func stateKey(_ value: String) -> String {
    if value == "all" { return "filters.allStates" }
    return value == "open" ? "filters.open" : "states." + value
  }

  private func filter(_ key: String, _ value: String?) {
    var next = query
    next[key] = value
    navigate(inboxPath("/comms/inbox", next))
  }

  @MainActor private func refresh() async {
    async let accounts: Void = loadEndpoints()
    await load()
    await accounts
  }

  @MainActor private func loadEndpoints() async {
    let revision = grant
    let read = UUID()
    endpointRequest = read
    if endpoints == nil, let cached = api.cachedGet("/api/v1/comms/endpoints") {
      endpoints = cached["endpoints"].items
      endpointGrant = revision
    }
    do {
      let value = try await api.get("/api/v1/comms/endpoints", forceNetwork: true)["endpoints"].items
      guard !Task.isCancelled, read == endpointRequest, grant == revision, api.isActive else { return }
      endpoints = value
      endpointGrant = revision
      endpointError = ""
    } catch {
      guard !Task.isCancelled, read == endpointRequest, grant == revision else { return }
      if inboxAccessLost(error) { endpoints = nil; endpointGrant = nil }
      endpointError = error.localizedDescription
      endpointErrorGrant = revision
    }
  }

  @MainActor private func load(more: Bool = false) async {
    guard !more || current && !loading else { return }
    let revision = grant
    let filter = key
    let generation = UUID()
    request = generation
    loading = true
    defer { if request == generation { loading = false } }
    var args = ["view": view, "sort": sort]
    if state != "all" { args["state"] = state }
    if query["lifecycle"] == nil { args["groupBy"] = "sender" }
    if query["unreplied"] == "true" { args["onlyUnreplied"] = "true" }
    for key in ["endpoint", "assignee", "team", "contact", "search", "stage", "lifecycle"] {
      args[["team": "teamId", "endpoint": "endpointId"][key] ?? key] = query[key]
    }
    if more { args["cursor"] = cursor }
    let initialPath = inboxPath("/api/v1/comms/conversations", args)
    if !more, !current, let cached = api.cachedGet(initialPath) {
      rows = cached["conversations"].items
      cursor = cached["nextCursor"].text
      loaded = true
      rowsKey = filter
      rowsGrant = revision
    }
    do {
      let visibleCount = !more && current ? rows.count : 0
      var next = more ? rows : []
      var ids = Set(next.map(\.id))
      var cursors = Set<String>()
      var following = ""
      repeat {
        let page = try await api.get(inboxPath("/api/v1/comms/conversations", args))
        try Task.checkCancellation()
        guard generation == request, grant == revision, api.isActive else { return }
        next += page["conversations"].items.filter { ids.insert($0.id).inserted }
        following = page["nextCursor"].text
        args["cursor"] = following
      } while next.count < visibleCount && !following.isEmpty && cursors.insert(following).inserted
      rows = next
      cursor = following
      loaded = true
      rowsKey = filter
      rowsGrant = revision
      error = ""
    } catch {
      guard !Task.isCancelled, request == generation, grant == revision else { return }
      if !current || inboxAccessLost(error) { rows = []; cursor = ""; loaded = false }
      rowsKey = filter
      rowsGrant = revision
      self.error = error.localizedDescription
    }
  }
}

func inboxAccessLost(_ error: Error) -> Bool {
  [401, 403, 404].contains((error as? ChatFailure)?.status ?? 0)
}

extension String {
  fileprivate var nonempty: String? { isEmpty ? nil : self }
}

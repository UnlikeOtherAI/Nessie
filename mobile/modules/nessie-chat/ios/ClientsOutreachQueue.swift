import SwiftUI

let reachViews = ["to_review", "scheduled", "with_agent", "sent", "skipped"]

func reachCriteria(_ parameters: [String: String]) -> [String: String] {
  var result = parameters.filter { ["request", "conversationId", "contactId", "lifecycle"].contains($0.key) && !$0.value.isEmpty }
  let unsent = parameters["unsent"] == "true"
  if unsent { result["unsent"] = "true"; result.removeValue(forKey: "lifecycle") }
  if parameters["mine"] == "true" { result["mine"] = "true" }
  if let view = parameters["view"], reachViews.contains(view), !(view == "skipped" && result["lifecycle"] != nil),
    (!unsent || reachViews.prefix(3).contains(view)) {
    result["view"] = view
    if view == "sent" { result["delivery"] = parameters["delivery"] }
  } else if !unsent && result["lifecycle"] == nil { result["view"] = "to_review" }
  return result
}

struct ReachQueue: View {
  @ObservedObject var api: ChatAPI
  let parameters: [String: String]
  let navigate: (String) -> Void
  @State private var rows: [ChatValue] = []
  @State private var summary = ChatValue.null
  @State private var cursor = ""
  @State private var busy = false
  @State private var loaded = false
  @State private var error = ""
  @State private var request = UUID()
  @State private var loadedFor: ClientsReadKey?
  var criteria: [String: String] { reachCriteria(parameters) }
  private var key: ClientsReadKey { ClientsReadKey(grant: ClientsGrant(api), query: criteria) }
  private var current: Bool { loadedFor == key }
  var view: String { criteria["view"] ?? "" }
  var requests: [String: String] {
    var options: [String: String] = [:]
    if current {
      for row in summary["requests"].items { options[row.id] = row.label }
      for row in rows where row["requestId"] != .null { options[row["requestId"].text] = row["requestTitle"].text }
    }
    if let id = criteria["request"], options[id] == nil { options[id] = reachText("b.menu.requests") }
    return options
  }
  func filter(_ key: String, _ value: String) {
    var next = criteria
    next[key] = value.isEmpty ? nil : value
    if key == "view" && value != "sent" { next["delivery"] = nil }
    navigate(reachURL(reachBox, next))
  }
  var body: some View {
    List {
      Section {
        Picker(reachText("r.table.status"), selection: Binding(get: { view }, set: { filter("view", $0) })) {
          if criteria["unsent"] != nil || criteria["lifecycle"] != nil { Text(reachText("b.sales.all")).tag("") }
          ForEach(reachViews.filter { criteria["unsent"] != nil ? reachViews.prefix(3).contains($0) :
            criteria["lifecycle"] == nil || $0 != "skipped" }, id: \.self) { key in
            Text(reachText("b.views." + key)).tag(key)
          }
        }
        Toggle(reachText("mine"), isOn: Binding(get: { criteria["mine"] == "true" }, set: { filter("mine", $0 ? "true" : "") }))
        if !requests.isEmpty {
          Picker(reachText("b.menu.requests"), selection: Binding(get: { criteria["request"] ?? "" }, set: { filter("request", $0) })) {
            Text(reachText("r.recipients.filters.all")).tag("")
            ForEach(requests.keys.sorted(), id: \.self) { Text(requests[$0] ?? "").tag($0) }
          }
        }
        if let stage = criteria["lifecycle"] {
          let label = current ? summary["lifecycle"].items.first { $0["key"].text == stage }?["label"].text ?? stage : stage
          LabeledContent(reachText("b.sales.title"), value: label)
        }
        if view == "sent" {
          Picker(reachText("b.tracking.outcome"), selection: Binding(get: { criteria["delivery"] ?? "" }, set: { filter("delivery", $0) })) {
            Text(reachText("r.recipients.filters.all")).tag("")
            ForEach(["bounced", "sent", "failed_address", "failed_temporary", "failed_full", "failed_policy", "failed",
              "delayed", "delivered", "relayed", "expanded", "delivery_unknown", "loaded", "pending", "off"], id: \.self) { key in
              Text(reachText("b.tracking." + (key == "bounced" ? "emailBounced" : key == "loaded" ? "imageLoaded" : key))).tag(key)
            }
          }
        }
      }
      if current && !error.isEmpty { ReachFailure(message: error) { Task { await load() } } }
      else if !current || !loaded { ProgressView() }
      else if rows.isEmpty {
        Text(reachText(criteria["delivery"] != nil ? "b.tracking.noMatches" : "b.empty." +
          (criteria["mine"] != nil ? "mine" : criteria["unsent"] != nil ? "unsent" : criteria["lifecycle"] != nil ? "lifecycle" : view)))
      }
      ForEach(current ? rows : [], id: \.id) { row in
        Button {
          ReachOutboxSession.scoped(api).remember(rows.map(\.id), criteria: criteria)
          navigate(reachURL(reachBox + "/" + row.id, criteria))
        } label: {
          VStack(alignment: .leading) {
            Text(row["recipient"]["name"].text)
            let preview = row["message"]["subject"].text
            Text(preview.isEmpty ? row["message"]["body"].text : preview).lineLimit(2).foregroundStyle(.secondary)
          }
        }
      }
      if current && !cursor.isEmpty { Button(reachText("b.queue.more")) { Task { await load(more: true) } }.disabled(busy) }
    }.navigationTitle(reachText("b.title")).refreshable { await load() }
    .task(id: key) {
      await load()
      while !Task.isCancelled {
        do { try await Task.sleep(nanoseconds: rows.contains { $0["status"].text == "sending" } ? 4_000_000_000 : 30_000_000_000) }
        catch { return }
        await load()
      }
    }
  }
  @MainActor private func load(more: Bool = false) async {
    guard !more || !busy && current else { return }
    let scope = key
    let read = UUID()
    request = read
    busy = true
    defer { if request == read { busy = false } }
    do {
      var filter = scope.query
      if more { filter["cursor"] = cursor }
      async let list = api.get(reachURL("/api/v1/comms/outbox/items", filter))
      async let counts = api.get(reachURL("/api/v1/comms/outbox/summary", ["mine": criteria["mine"] ?? ""]))
      let (page, info) = try await (list, counts)
      guard request == read, !Task.isCancelled, ClientsGrant(api) == scope.grant, api.isActive else { return }
      let next = page["items"].items
      rows = more ? rows + next.filter { row in !rows.contains { $0.id == row.id } } : next
      summary = info; cursor = page["nextCursor"].text; loaded = true; loadedFor = scope; error = ""
    } catch {
      guard request == read, !Task.isCancelled, ClientsGrant(api) == scope.grant else { return }
      if !current || ReachOutboxEdit.denied(error) { rows = []; summary = .null; cursor = ""; loaded = false }
      loadedFor = scope
      self.error = error.localizedDescription
    }
  }
}

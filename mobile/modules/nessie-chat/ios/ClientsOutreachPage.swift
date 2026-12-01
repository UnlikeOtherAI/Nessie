import SwiftUI

private struct ReachDocumentNavigation: EnvironmentKey {
  static let defaultValue: (String) -> Void = { _ in }
}
extension EnvironmentValues {
  var reachDocumentNavigation: (String) -> Void {
    get { self[ReachDocumentNavigation.self] }
    set { self[ReachDocumentNavigation.self] = newValue }
  }
}

func reachText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(ClientsText(key, "ClientsOutreach")) { text, pair in
    text.replacingOccurrences(of: "{{" + pair.key + "}}", with: pair.value)
      .replacingOccurrences(of: "{{" + pair.key + ", number}}", with: pair.value)
  }
}

func reachURL(_ path: String, _ parameters: [String: String]) -> String {
  var parts = URLComponents()
  parts.path = path
  let items = parameters.sorted { $0.key < $1.key }.compactMap {
    $0.value.isEmpty ? nil : URLQueryItem(name: $0.key, value: $0.value)
  }
  parts.queryItems = items.isEmpty ? nil : items
  return parts.string ?? path
}

func reachCount(_ key: String, _ count: Int) -> String {
  let form = count == 1 ? "_one" : (2...4).contains(count) ? "_few" : "_other"
  return reachText(key + form, ["count": String(count)])
}

extension ChatValue {
  var reachObject: [String: ChatValue] {
    if case let .object(values) = self { return values }
    return [:]
  }
}

let reachRoot = "/api/comms/outreach"
let reachHome = "/comms/outreach"
let reachBox = "/comms/outbox"
let reachChannels = ["email", "sms", "whatsapp"]

struct ReachRights {
  var endpoints: [ChatValue] = []
  var admin = false
  var writer: Bool { admin || endpoints.contains { $0["canManage"].yes } }
  var creators: [ChatValue] {
    endpoints.filter { (admin || $0["canManage"].yes) && $0["status"].text == "active"
      && reachChannels.contains($0["provider"].text)
      && ($0["provider"].text != "whatsapp" || $0["whatsAppTemplateSender"] != .flag(false)) }
  }

  static func read(_ api: ChatAPI) async throws -> Self {
    async let channels = api.get("/api/comms/endpoints")
    async let session = api.get("/api/auth/me")
    return try await Self(endpoints: channels["endpoints"].items,
      admin: session["user"]["roleIds"].items.contains { ["owner", "admin"].contains($0.text) })
  }
}

struct ReachFailure: View {
  let message: String
  let retry: () -> Void
  var body: some View {
    Text(message).foregroundStyle(.red)
    Button(reachText("r.actions.retry"), action: retry)
  }
}

struct ReachPurpose: View {
  @Binding var value: String
  var body: some View {
    Picker(reachText("r.purpose.label"), selection: $value) {
      ForEach(["marketing", "service"], id: \.self) { Text(reachText("r.purpose." + $0)).tag($0) }
    }
    Text(reachText("r.purpose.help." + value)).font(.footnote).foregroundStyle(.secondary)
  }
}

struct ReachLanguage: View {
  let title: String
  @Binding var value: String
  private let languages = ["ar", "bn", "cs", "da", "de", "el", "en", "en-GB", "en-US", "es", "fi", "fr",
    "he", "hi", "hu", "id", "it", "ja", "ko", "ms", "nl", "no", "pl", "pt", "pt-BR", "ro", "ru", "sk",
    "sv", "th", "tr", "uk", "ur", "vi", "zh", "zh-CN", "zh-TW"]
  var body: some View {
    Picker(title, selection: $value) {
      ForEach(languages.contains(value) ? languages : [value] + languages, id: \.self) { language in
        Text(language.isEmpty ? title : Locale.current.localizedString(forIdentifier: language) ?? language).tag(language)
      }
    }
  }
}

struct ClientsOutreachPage: View {
  let api: ChatAPI
  let route: String
  let navigate: (String) -> Void
  var body: some View {
    let parts = URLComponents(string: route)
    let segments = (parts?.path ?? "").split(separator: "/").map(String.init)
    let query = (parts?.queryItems ?? []).reduce(into: [String: String]()) { $0[$1.name] = $1.value }
    Group {
      if segments == ["comms", "outbox"] {
        ReachQueue(api: api, parameters: query, navigate: navigate)
      } else if segments == ["comms", "outreach"] {
        ReachHome(api: api, parameters: query, navigate: navigate)
      } else if let id = segments.last, UUID(uuidString: id) != nil {
        switch Array(segments.dropLast()) {
        case ["comms", "outbox"]: ReachReader(api: api, id: id, parameters: query, navigate: navigate, edit: ReachOutboxSession.scoped(api).edit(id))
        case ["comms", "outreach", "batches"]: ReachBatch(api: api, id: id, navigate: navigate)
        case ["comms", "outreach", "templates"]: ReachTemplate(api: api, id: id)
        default: Text(reachText("r.batch.notFound"))
        }
      } else { Text(reachText("r.batch.notFound")) }
    }.environment(\.reachDocumentNavigation, navigate).id(route).id(ObjectIdentifier(api.drafts))
  }
}

struct ReachHome: View {
  let api: ChatAPI
  let parameters: [String: String]
  let navigate: (String) -> Void
  @State private var rows: [ChatValue] = []
  @State private var rights = ReachRights()
  @State private var cursor = ""
  @State private var loaded = false
  @State private var busy = false
  @State private var creating = false
  @State private var usedDoor = false
  @State private var error = ""
  var templates: Bool { parameters["tab"] == "templates" }

  var body: some View {
    List {
      Picker(reachText("r.home.title"), selection: Binding(get: { templates }, set: {
        navigate($0 ? reachHome + "?tab=templates" : reachHome)
      })) {
        Text(reachText("r.table.label")).tag(false)
        Text(reachText("r.home.templatesTitle")).tag(true)
      }.pickerStyle(.segmented)
      if templates ? rights.writer : !rights.creators.isEmpty {
        Button(reachText(templates ? "t.list.new" : "r.home.newBatch")) { creating = true }
      }
      if !error.isEmpty {
        ReachFailure(message: error) { Task { await load() } }
      } else if !loaded { ProgressView() }
      else if rows.isEmpty { Text(reachText(templates ? "t.list.firstTime.body" : "r.home.firstTime.body")) }
      ForEach(rows, id: \.id) { row in
        Button { navigate(reachHome + (templates ? "/templates/" : "/batches/") + row.id) } label: {
          VStack(alignment: .leading) {
            Text(row.label)
            Text(templates ? reachText("r.purpose." + row["purpose"].text)
              : reachText("r.status." + row["status"].text) + " · " + row["endpoint"].label)
              .font(.caption).foregroundStyle(.secondary)
          }
        }
      }
      if !cursor.isEmpty { Button(reachText("r.home.more")) { Task { await load(more: true) } }.disabled(busy) }
    }
    .navigationTitle(reachText(templates ? "r.home.templatesTitle" : "r.home.title"))
    .task { await load() }.refreshable { await load() }
    .sheet(isPresented: $creating) {
      NavigationStack {
        if templates {
          ReachTemplateCreate(api: api) { id in creating = false; navigate(reachHome + "/templates/" + id) }
        } else {
          ReachBatchForm(api: api, rights: rights, batch: .null, initialList: parameters["list"] ?? "",
            navigate: { creating = false; navigate($0) }) { batch in
            creating = false
            navigate(reachHome + "/batches/" + batch.id)
          }
        }
      }
    }
  }

  @MainActor private func load(more: Bool = false) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      var filter = parameters.filter { ["conversationId", "recordId"].contains($0.key) }
      if more { filter["cursor"] = cursor }
      let page = try await api.get(templates ? reachRoot + "/templates" : reachURL(reachRoot + "/batches", filter))
      rights = try await ReachRights.read(api)
      let next = page[templates ? "templates" : "rows"].items
      rows = more ? rows + next.filter { r in !rows.contains { $0.id == r.id } } : next
      cursor = page["meta"]["nextCursor"].text
      loaded = true
      error = ""
      if !templates && !usedDoor && parameters["new"] == "1" {
        usedDoor = true
        creating = !rights.creators.isEmpty
      }
    } catch { rows = []; rights = ReachRights(); self.error = error.localizedDescription }
  }
}

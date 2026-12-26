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
  values.reduce(localizedText(key, table: "ClientsOutreach")) { text, pair in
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

let reachRoot = "/api/v1/comms/outreach"
let reachHome = "/comms/outreach"
let reachBox = "/comms/outbox"
let reachChannels = ["email", "sms", "whatsapp"]

struct ReachRights {
  var endpoints: [ChatValue] = []
  var admin = false
  var writer: Bool { admin || endpoints.contains { $0["canManage"].yes } }
  /// The channels a new batch can go out on. WhatsApp batches are not delivered yet.
  var creators: [ChatValue] {
    endpoints.filter { (admin || $0["canManage"].yes) && $0["status"].text == "active"
      && ["email", "sms"].contains($0["provider"].text) }
  }
  /// The channels a WhatsApp wording can be submitted through; a number connected under Channels is not one.
  var templateSenders: [ChatValue] {
    endpoints.filter { (admin || $0["canManage"].yes) && $0["status"].text == "active"
      && $0["provider"].text == "whatsapp" && $0["whatsAppTemplateSender"] != .flag(false) }
  }

  static func read(_ api: ChatAPI) async throws -> Self {
    async let channels = api.get("/api/v1/comms/endpoints")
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
  var help = "r.purpose.help."
  var body: some View {
    Picker(reachText("r.purpose.label"), selection: $value) {
      ForEach(["marketing", "service"], id: \.self) { Text(reachText("r.purpose." + $0)).tag($0) }
    }
    Text(reachText(help + value)).font(.footnote).foregroundStyle(.secondary)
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
        Text(language.isEmpty ? title : Locale.current.localizedString(forIdentifier: language) ?? language)
          .tag(language)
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
        case ["comms", "outbox"]:
          ReachReader(api: api, id: id, parameters: query, navigate: navigate,
            edit: ReachOutboxSession.scoped(api).edit(id))
        case ["comms", "outreach", "batches"]: ReachBatch(api: api, id: id, navigate: navigate)
        case ["comms", "outreach", "templates"]: ReachTemplate(api: api, id: id)
        default: Text(reachText("r.batch.notFound"))
        }
      } else { Text(reachText("r.batch.notFound")) }
    }.environment(\.reachDocumentNavigation, navigate).id(parts?.path)
  }
}

struct ReachHome: View {
  @ObservedObject var api: ChatAPI
  let parameters: [String: String]
  let navigate: (String) -> Void
  @State private var rows: [ChatValue] = []
  @State private var rights = ReachRights()
  @State private var cursor = ""
  /// How many pages the person has asked for. Every read, the timed one too, reads them all again.
  @State private var pages = 1
  @State private var loaded = false
  @State private var busy = false
  @State private var creating = false
  @State private var createTemplate = false
  @State private var usedDoor: String?
  @State private var request = UUID()
  @State private var loadedFor: ClientsReadKey?
  @State private var rightsGrant: ClientsGrant?
  @State private var error = ""
  var templates: Bool { parameters["tab"] == "templates" }
  private var key: ClientsReadKey { ClientsReadKey(grant: ClientsGrant(api), query: parameters) }
  private var current: Bool { loadedFor == key }
  private var canCreate: Bool {
    rightsGrant == key.grant && (!templates || rights.writer)
  }

  var body: some View {
    List {
      Picker(reachText("r.home.title"), selection: Binding(get: { templates }, set: {
        navigate($0 ? reachHome + "?tab=templates" : reachHome)
      })) {
        Text(reachText("r.table.label")).tag(false)
        Text(reachText("r.home.templatesTitle")).tag(true)
      }.pickerStyle(.segmented)
      if canCreate {
        Button(reachText(templates ? "t.list.new" : "r.home.newBatch")) {
          createTemplate = templates
          creating = true
        }
      }
      if current && !error.isEmpty {
        ReachFailure(message: error) { Task { await load() } }
      } else if !current || !loaded {
        ProgressView()
      } else if rows.isEmpty {
        Text(reachText(templates ? "t.list.firstTime.body" : "r.home.firstTime.body"))
      }
      ForEach(current ? rows : [], id: \.id) { row in
        Button { navigate(reachHome + (templates ? "/templates/" : "/batches/") + row.id) } label: {
          VStack(alignment: .leading) {
            Text(row.label)
            Text(templates ? reachText("r.purpose." + row["purpose"].text) + "\n" + reachWordingSummary(row)
              : reachBatchDetail(row))
              .font(.caption).foregroundStyle(.secondary)
          }
        }
      }
      if current && !cursor.isEmpty {
        Button(reachText("r.home.more")) {
          pages += 1
          Task { await load() }
        }.disabled(busy)
      }
    }
    .navigationTitle(reachText(templates ? "r.home.templatesTitle" : "r.home.title"))
    .task(id: key) {
      if parameters["new"] != "1" { usedDoor = nil }
      pages = 1
      await load()
      while !templates && !Task.isCancelled {
        let sending = rows.contains { $0["status"].text == "sending" }
        try? await Task.sleep(for: .seconds(sending ? 4 : 30))
        if !Task.isCancelled && !busy { await load() }
      }
    }.refreshable { await load() }
    .sheet(isPresented: $creating) {
      NavigationStack {
        if createTemplate {
          ReachTemplateCreate(api: api) { id in
            creating = false
            navigate(reachHome + "/templates/" + id)
          }
        } else {
          ReachBatchForm(api: api, rights: rights, batch: .null, initialList: parameters["list"] ?? "",
            navigate: {
              creating = false
              navigate($0)
            }, saved: { batch in
              creating = false
              navigate(reachHome + "/batches/" + batch.id)
            })
        }
      }.disabled(rightsGrant != key.grant || (createTemplate && !rights.writer))
    }
  }

  @MainActor private func load() async {
    let scope = key
    let read = UUID()
    request = read
    busy = true
    defer { if request == read { busy = false } }
    do {
      async let rightsRead = ReachRights.read(api)
      let listed = try await readRows()
      let access = try await rightsRead
      guard request == read, !Task.isCancelled, ClientsGrant(api) == scope.grant, api.isActive else { return }
      rights = access
      rightsGrant = scope.grant
      rows = listed.rows
      cursor = listed.cursor
      loaded = true
      loadedFor = scope
      error = ""
      openDoor()
    } catch {
      guard request == read, !Task.isCancelled, ClientsGrant(api) == scope.grant else { return }
      let denied = ReachOutboxEdit.denied(error)
      if !current || denied {
        rows = []
        cursor = ""
        loaded = false
        rights = ReachRights()
        rightsGrant = nil
      }
      loadedFor = scope
      self.error = reachRefusal(error, reachText(templates ? "t.list.loadFailed" : "r.home.loadFailed"))
    }
  }

  private func readRows() async throws -> (rows: [ChatValue], cursor: String) {
    var filter = parameters.filter { ["conversationId", "recordId"].contains($0.key) }
    if templates { filter = [:] }
    var found: [ChatValue] = []
    var next = ""
    for index in 0..<pages {
      if index > 0 && next.isEmpty { break }
      filter["cursor"] = next
      let page = try await api.get(reachURL(reachRoot + (templates ? "/templates" : "/batches"), filter))
      let listed = page[templates ? "templates" : "rows"].items.filter { $0["archivedAt"].text.isEmpty }
      found += listed.filter { row in !found.contains { $0.id == row.id } }
      next = page["meta"]["nextCursor"].text
    }
    return (found, next)
  }

  private func openDoor() {
    let door = parameters["list"] ?? ""
    if !templates && usedDoor != door && parameters["new"] == "1" {
      usedDoor = door
      createTemplate = false
      creating = true
    }
  }
}

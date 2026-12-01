import SwiftUI

func recordsText(_ key: String) -> String { ClientsText(key, "ClientsRecords") }

func recordsError(_ error: Error) -> String {
  if let code = (error as? ChatFailure)?.code, code.hasPrefix("CRM_") {
    let key = "fields.errors." + code
    let message = recordsText(key)
    if message != key { return message }
  }
  return error.localizedDescription
}

func recordsSegment(_ value: String) -> String {
  value.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
}

func recordsURL(_ path: String, _ params: [String: String]) -> String {
  var components = URLComponents()
  components.queryItems = params.sorted { $0.key < $1.key }.compactMap {
    $0.value.isEmpty ? nil : URLQueryItem(name: $0.key, value: $0.value)
  }
  guard let query = components.percentEncodedQuery, !query.isEmpty else { return path }
  return path + "?" + query.replacingOccurrences(of: "+", with: "%2B")
}

struct RecordsScope {
  let kind: String
  let provider: String
  let team: String
  let object: String
  var identity: String { recordsSegment(provider) + "/" + recordsSegment(team) }
  var profile: String { "/api/comms/crm-profiles/" + identity }
  var base: String {
    "/api/comms/crm-records/" + kind + "/" + identity
      + (object.isEmpty ? "" : "/objects/" + recordsSegment(object))
  }
  func directory(_ id: String) -> String { "/comms/objects/" + identity + "/" + recordsSegment(id) }
  func detail(_ object: String, _ id: String) -> String {
    "/comms/records/" + identity + "/" + recordsSegment(object) + "/" + recordsSegment(id)
  }
  var fields: String { recordsURL("/comms/fields/" + kind, ["team":team, "object":object]) }
  func forObject(_ id: String) -> Self {
    Self(kind: "objects", provider: provider, team: team, object: id)
  }
}

struct RecordsAddress {
  let parts: [String]
  let query: [URLQueryItem]
  init(_ route: String) {
    let url = URLComponents(string: route)
    parts = (url?.percentEncodedPath ?? "").split(separator: "/").map {
      String($0).removingPercentEncoding ?? ""
    }
    query = url?.queryItems ?? []
  }
  subscript(_ n: Int) -> String { parts.indices.contains(n) ? parts[n] : "" }
  subscript(_ key: String) -> String { query.first { $0.name == key }?.value ?? "" }
}

struct ClientsRecordsPage: View {
  let api: ChatAPI
  let route: String
  let navigate: (String) -> Void
  var body: some View {
    RecordsScreen(api: api, address: RecordsAddress(route), navigate: navigate)
      .id(api.generation + "|" + api.teamID + "|" + route)
  }
}

private struct RecordsScreen: View {
  let api: ChatAPI
  let address: RecordsAddress
  let navigate: (String) -> Void
  @State private var authority: ChatValue = .null
  @State private var catalog: ChatValue = .null
  @State private var canConfigure = false
  @State private var loaded = false
  @State private var error = ""
  private var family: String { address[1] }
  private var fixed: Bool { !address[2].isEmpty }
  private var scope: RecordsScope {
    let object: String
    switch family {
    case "objects", "records": object = address[4]
    case "businesses" where fixed: object = catalog["mapping"]["objects"]["business"].text
    case "customers": object = catalog["mapping"]["objects"]["person"].text
    default: object = ""
    }
    return RecordsScope(kind: family == "businesses" ? "businesses" : family == "customers" ? "contacts" : "objects",
      provider: authority["provider"].text, team: api.teamID, object: object)
  }
  private var title: String {
    if family == "businesses" { return recordsText("businesses.title") }
    if family == "locations" { return recordsText("profiles.roles.location") }
    if family == "profile-model" { return recordsText("profiles.roles.person") }
    return catalog["objects"].items.first { $0.id == scope.object }?.label ?? recordsText("profiles.objects")
  }

  var body: some View {
    Group {
      if !error.isEmpty {
        RecordsProblem(message: error, retry: { await load() }).navigationTitle(title)
      } else if !loaded {
        ProgressView().navigationTitle(title)
      } else if authority == .null {
        VStack {
          Text(recordsText("create.noCrm"))
          if canConfigure {
            Button(recordsText("create.configure")) { navigate("/admin/apps/deep-crm") }
          }
        }.navigationTitle(title)
      } else if family == "records" || family == "customers" || (family == "businesses" && fixed) {
        RecordsDetail(api: api, scope: scope, catalog: catalog, authority: authority,
          recordID: family == "records" ? address[5] : address[4], address: address, navigate: navigate)
      } else if family == "objects" && scope.object.isEmpty {
        List(catalog["objects"].items, id: \.id) { item in
          Button(item.label) { navigate(scope.directory(item.id)) }
        }.navigationTitle(title)
      } else {
        RecordsDirectory(api: api, scope: scope, catalog: catalog, location: family == "locations",
          address: address, navigate: navigate).navigationTitle(title)
      }
    }
    .task { await load() }
  }

  @MainActor private func load() async {
    if family == "profile-model" { navigate("/comms/customers"); return }
    error = ""
    loaded = false
    do {
      guard family == "customers" || (fixed ? address[3] : address["team"]).isEmpty ||
        (fixed ? address[3] : address["team"]) == api.teamID else {
        throw ChatFailure(message: recordsText("detail.unavailable"))
      }
      let authorities = try await api.get("/api/comms/crm-authorities")
      let row = authorities["authorities"].items.first {
        $0["teamId"].text == api.teamID && (!fixed || ($0["provider"].text == address[2] &&
          (address[3] == api.teamID || (family == "customers" && address[3] == $0["externalTeamId"].text))))
      }
      let result: ChatValue
      if let row {
        let scope = RecordsScope(kind: "", provider: row["provider"].text, team: api.teamID, object: "")
        do { result = try await api.get(scope.profile + "/catalog") }
        catch where family == "customers" { result = .null }
        guard (family == "customers" && result == .null) ||
          (result["provider"].text == scope.provider && result["teamId"].text == scope.team) else {
          throw ChatFailure(message: recordsText("detail.unavailable"))
        }
      } else { result = .null }
      try Task.checkCancellation()
      authority = row ?? .null
      catalog = result
      canConfigure = authorities["teams"].items.first { $0.id == api.teamID }?["canConfigure"].yes == true
      loaded = true
    } catch { if !Task.isCancelled { self.error = recordsError(error) } }
  }
}

struct RecordsProblem: View {
  let message: String
  let retry: () async -> Void
  var body: some View {
    VStack(alignment: .leading) {
      Text(message)
      Button(recordsText("contact.retry")) { Task { await retry() } }
    }
  }
}

struct RecordsDirectory: View {
  let api: ChatAPI
  let scope: RecordsScope
  let catalog: ChatValue
  let location: Bool
  let address: RecordsAddress
  let navigate: (String) -> Void
  @State private var search: String
  @State private var state: String
  @State private var cursor: String
  @State private var previous: [String]
  @State private var limit: Int
  @State private var page: ChatValue = .null
  @State private var error = ""
  @State private var creating = false
  @State private var schemas: [String: ChatValue] = [:]

  init(api: ChatAPI, scope: RecordsScope, catalog: ChatValue, location: Bool,
    address: RecordsAddress, navigate: @escaping (String) -> Void) {
    self.api = api
    self.scope = scope
    self.catalog = catalog
    self.location = location
    self.address = address
    self.navigate = navigate
    _search = State(initialValue: address["q"])
    _state = State(initialValue: address["state"] == "deleted" ? "deleted" : "active")
    let scopeMatches = address["scope"] == scope.team || (!address["team"].isEmpty && address["scope"].isEmpty)
    let cursor = scopeMatches ? address["cursor"] : ""
    _cursor = State(initialValue: cursor)
    _previous = State(initialValue: cursor.isEmpty ? [] : [""] + address.query.filter { $0.name == "trail" }.compactMap(\.value))
    _limit = State(initialValue: [10,25,50,100].contains(Int(address["limit"]) ?? 0) ? Int(address["limit"])! : 25)
  }
  private var path: String {
    recordsURL("/api/comms/crm-records/" + scope.kind, ["teamId":scope.team, "objectId":scope.object,
      "role":location ? "location" : "", "query":search, "recordState":state, "limit":String(limit), "cursor":cursor])
  }
  private var createScope: RecordsScope {
    location ? scope.forObject(catalog["mapping"]["objects"]["location"].text) : scope
  }
  private var addTitle: String {
    recordsText(location ? "profiles.addLocation" : scope.kind == "businesses" ? "businesses.add" : "profiles.createRecord")
  }
  var body: some View {
    List {
      TextField(recordsText("profiles.searchRecords"), text: $search).textFieldStyle(.roundedBorder)
      Picker(recordsText("recordLifecycle.show"), selection: $state) {
        Text(recordsText("recordLifecycle.active")).tag("active")
        Text(recordsText("recordLifecycle.deleted")).tag("deleted")
      }.pickerStyle(.segmented)
      if state == "active" && (scope.kind == "businesses" || !createScope.object.isEmpty) {
        Button(addTitle) { creating = true }
      }
      if !location { Button(recordsText("fields.title")) { navigate(scope.fields) } }
      if !error.isEmpty { RecordsProblem(message: error, retry: { await load() }) }
      else if page == .null { ProgressView() }
      else {
        ForEach(page["scopes"].items.filter { $0["status"].text != "ready" }, id: \.self) { failure in
          let code = failure["status"].text
          let key = "fields.errors." + code
          let message = recordsText(key)
          Text(message == key ? recordsText("fields.loadFailed") : message)
        }
        if page["records"].items.isEmpty {
          Text(recordsText(state == "deleted" ? "recordLifecycle.empty" : search.isEmpty
            ? (location ? "profiles.noLocations" : scope.kind == "businesses" ? "businesses.noneYet" : "profiles.noRecords") : "profiles.noMatch"))
        }
        ForEach(page["records"].items.filter { $0["teamId"].text == scope.team && $0["provider"].text == scope.provider }, id: \.self) { row in
          Button { navigate(scope.detail(row["objectId"].text, row.id)) } label: {
            VStack(alignment: .leading) {
              Text(row.label)
              let info = summary(row)
              if !info.isEmpty { Text(info).font(.caption).foregroundStyle(.secondary) }
            }
          }
        }
        RecordsPager(cursor: $cursor, previous: $previous, limit: $limit, next: page["nextCursor"].text)
      }
    }
    .onChange(of: [search,state,String(limit)]) { _, _ in cursor = ""; previous = [] }
    .task(id: path) { await load() }
    .sheet(isPresented: $creating, onDismiss: { Task { await load() } }) {
      RecordsForm(api: api, scope: createScope, catalog: catalog, record: .null, suppliedSchema: .null,
        title: addTitle) { id, object in
          creating = false
          navigate(scope.detail(object, id))
        }
    }
  }
  private func summary(_ row: ChatValue) -> String {
    let fields = schemas[row["objectId"].text]?["fields"].items ?? []
    func display(_ key: String) -> String {
      guard !row["redactedKeys"].items.contains(.string(key)) else { return "" }
      let value = row["values"][key]
      let first = value.items.first ?? value
      if key == "last_activity_at", let date = try? Date(first.text, strategy: .iso8601) {
        return date.formatted(.relative(presentation: .named))
      }
      return fields.first { $0["key"].text == key }?["options"].items.first { $0["value"] == first }?.label ?? first.recordsDisplay
    }
    let parts: [String]
    if location { parts = ["kind","address","phones","nessie_owned_by"].map(display) }
    else if scope.kind == "businesses" {
      let site = ["website","domains","domain"].map(display).first { !$0.isEmpty } ?? ""
      parts = [site] + ["industry","lifecycle_stage","last_activity_at"].map(display)
    } else { parts = [] }
    return parts.filter { !$0.isEmpty }.joined(separator: " · ")
  }
  @MainActor private func load() async {
    page = .null
    error = ""
    do {
      try await Task.sleep(for: .milliseconds(180))
      let result = try await api.get(path)
      try Task.checkCancellation()
      page = result
      var metadata: [String: ChatValue] = [:]
      for object in Set(result["records"].items.filter {
        $0["teamId"].text == scope.team && $0["provider"].text == scope.provider
      }.map { $0["objectId"].text }) {
        metadata[object] = try? await api.get(scope.forObject(object).base + "/schema")
        try Task.checkCancellation()
      }
      schemas = metadata
    } catch { if !Task.isCancelled { self.error = recordsError(error) } }
  }
}

struct RecordsPager: View {
  @Binding var cursor: String
  @Binding var previous: [String]
  @Binding var limit: Int
  let next: String
  var body: some View {
    HStack {
      Button { cursor = previous.popLast() ?? "" } label: {
        Image(systemName: "chevron.left")
      }.disabled(previous.isEmpty).accessibilityLabel(recordsText("previous"))
      Picker(recordsText("pageSize"), selection: $limit) {
        ForEach([10,25,50,100], id: \.self) { Text(String($0)).tag($0) }
      }.pickerStyle(.menu)
      Button { previous.append(cursor); cursor = next } label: {
        Image(systemName: "chevron.right")
      }.disabled(next.isEmpty).accessibilityLabel(recordsText("next"))
    }.buttonStyle(.borderless)
  }
}

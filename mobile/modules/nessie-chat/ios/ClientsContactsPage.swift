import NessieUI
import SwiftUI

func contactsText(_ key: String) -> String { localizedText(key, table: "ClientsContacts") }

/// Where a person reaches the team: one name per network. A CRM person nobody has written as yet has none.
func contactsChannels(_ row: ChatValue) -> String {
  var seen = Set<String>()
  let providers = row["channels"].items.map { $0["provider"].text }.filter { !$0.isEmpty && seen.insert($0).inserted }
  if providers.isEmpty { return contactsText("contacts.noChannels") }
  return providers.map { contactsText("providers." + $0) }.joined(separator: ", ")
}

func contactsID(_ value: String) -> String {
  ClientsLink.segment(value)
}

func contactsURL(_ path: String, _ query: [String: String]) -> String {
  let items = query.filter { !$0.value.isEmpty }.sorted { $0.key < $1.key }
  return items.isEmpty ? path : path + "?" + items.map { contactsID($0.key) + "=" + contactsID($0.value) }.joined(separator: "&")
}

struct ContactsRoute {
  let address: RecordsAddress
  var path: String { address.path }
  var parts: [String] { Array(address.parts.dropFirst(2)) }
  var trail: [String] { address.query.filter { $0.name == "trail" }.compactMap(\.value) }
  init(_ route: String) { address = RecordsAddress(route) }
  subscript(_ key: String) -> String { address[key] }
  func updating(_ values: [String: String], paging: Bool = false) -> String {
    address.updating(values, removing:paging ? [] : ["cursor","page","direction","trail"])
  }
  func pageURL(_ page: Int, cursor: String, direction: String = "", trail: [String] = []) -> String {
    address.updating(["cursor":cursor,"page":page == 0 ? "" : String(page),"direction":direction], removing:["trail"],
      append:trail.map { URLQueryItem(name:"trail",value:$0) })
  }
}

func personRoute(_ key: ChatValue, team: String? = nil) -> String {
  "/comms/customers/" + [key["provider"].text, team ?? key["teamId"].text, key["recordId"].text].map(contactsID).joined(separator: "/")
}

struct ClientsContactsPage: View {
  let api: ChatAPI
  let route: String
  let navigate: (String) -> Void
  var body: some View {
    let location = ContactsRoute(route)
    Group {
      switch location.parts.count {
      case 0: ContactsDirectory(api: api, location: location, navigate: navigate)
      case 1: ContactsPerson(api: api, location: location, navigate: navigate)
      case 3: ClientsRecordsPage(api: api, route: route, navigate: navigate)
      default: Text(contactsText("contacts.unavailable")).navigationTitle(contactsText("contacts.title"))
      }
    }.id(api.generation + "|" + api.teamID + "|" + (location.parts.count == 3 ? location.path : route))
  }
}

struct ContactsDirectory: View {
  @Environment(\.scenePhase) private var scenePhase
  @State private var readVersion = 0
  let api: ChatAPI
  let location: ContactsRoute
  let navigate: (String) -> Void
  @State private var result: ChatValue = .null
  @State private var authorities: ChatValue = .null
  @State private var lists: [ChatValue] = []
  @State private var stages: [ChatValue] = []
  @State private var endpoints: [ChatValue] = []
  @State private var preview: [ChatValue] = []
  @State private var previewTotal = 0
  @State private var canAddChannel = false
  @State private var suggestions: [ChatValue] = []
  @State private var managed: Set<String> = []
  @State private var search = ""
  @State private var error = ""
  @State private var editingList = ""
  @State private var member: ChatValue = .null
  @State private var name = ""
  @State private var deleteList = false
  @State private var createPerson = false
  @State private var importing = false
  @State private var personObject = ""
  @State private var busy = false

  var view: String { ["unlinked", "suggestions"].contains(location["view"]) ? location["view"] : "people" }
  var list: String { view == "people" ? location["list"] : "" }
  var authority: ChatValue? { authorities["authorities"].items.first { $0["teamId"].text == api.teamID } }
  var team: String { api.teamID }
  var title: String {
    if !list.isEmpty { return lists.first { $0.id == list }?.label ?? contactsText("lists.title") }
    return contactsText(view == "people" ? "contacts.title" : view == "unlinked" ? "unlinked.title" : "suggestions.title")
  }
  func update(_ changes: [String: String]) { navigate(location.updating(changes)) }
  func segment(_ value: String, list: String = "") {
    navigate(contactsURL("/comms/customers", ["view": value, "list": list]))
  }
  var body: some View {
    ThemedList {
      Menu(title) {
        Button(contactsText("contacts.title")) { segment("people") }
        Button(contactsText("unlinked.title")) { segment("unlinked") }
        Button(contactsText("suggestions.title")) { segment("suggestions") }
        ForEach(lists, id: \.id) { row in
          Button(contactsFill("add.countedChoice", ["name": row.label, "count": String(row["count"].count)])) {
            segment("people", list: row.id)
          }
        }
      }
      if list.isEmpty {
        if view != "suggestions" {
          TextField(contactsText("contacts.search"), text: $search)
            .submitLabel(.search).onSubmit { update(["q": search.trimmingCharacters(in: .whitespaces)]) }
        }
        filters
      } else if lists.contains(where: { $0.id == list }) {
        Menu(contactsText("lists.title")) {
          Button(contactsText("lists.rename.label")) { name = title; editingList = "rename" }
          Button(contactsText("newsletter.door.sendToList"), action: { navigate(contactsURL("/comms/newsletter", ["new":"1","list":list])) })
          Button(contactsText("outreach.doorways.messageList"), action: { navigate(contactsURL("/comms/outreach", ["new":"1","list":list])) })
          Button(contactsText("newsletter.door.signupForm")) { navigate(contactsURL("/comms/newsletter", ["tab":"forms","newForm":"1","list":list])) }
          Button(contactsText("lists.delete.action"), role: .destructive) { deleteList = true }
        }
      }
      if result == .null && error.isEmpty { ProgressView() }
      if !error.isEmpty {
        Text(error).foregroundStyle(.red)
        Button(contactsText("contacts.retry")) { Task { await load() } }
      }
      if !preview.isEmpty {
        Section(contactsText("unlinked.title")) {
          ForEach(preview, id: \.id) { row in contactRow(row) }
          if previewTotal > preview.count {
            Button(contactsFill("unlinked.showAll", ["count": String(previewTotal)])) { update(["view":"unlinked"]) }
          }
        }
        Text(contactsText("unlinked.inCrm")).font(.headline)
      }
      ForEach(result["rows"].items, id: \.self) { row in
        if view == "suggestions" { suggestion(row) } else { contactRow(row) }
      }
      if result != .null && result["rows"].items.isEmpty { emptyState }
      paging
      if !result["rows"].items.isEmpty {
        Picker(contactsText("common.pagination.itemsPerPage"),selection:Binding(get:{ Int(location["limit"]) ?? 25 },set:{ update(["limit":String($0)]) })) {
          ForEach([10,25,50,100],id:\.self) { Text(String($0)).tag($0) }
        }
      }
    }
    .navigationTitle(title)
    .toolbar {
      if view != "suggestions" {
        Menu {
          if let authority {
            Button(contactsText("unlinked.create")) { createPerson = true }
            Button(contactsText("add.title")) { importing = true }
            Button(contactsText("fields.title")) { navigate(contactsURL("/comms/fields/contacts", ["team":team])) }
            if !personObject.isEmpty {
              Button(contactsText("recordLifecycle.deleted")) { navigate("/comms/objects/" + [authority["provider"].text,api.teamID,personObject].map(contactsID).joined(separator:"/") + "?state=deleted") }
            }
          }
          Button(contactsText("lists.new.title")) { member = .null; name = ""; editingList = "new" }
        } label: { Image(systemName: "plus").accessibilityLabel(contactsText("lists.new.title") + ", " + contactsText("unlinked.create")) }
      }
    }
    .disabled(busy)
    .refreshable { await load() }
    .task {
      if !location["team"].isEmpty && location["team"] != team {
        navigate(location.updating(["team":"","stage":"","endpoint":"","list":"","importId":"","pauseImport":"","review":"","add":""]))
        return
      }
      search = location["q"]
      await load()
      importing = authority != nil && (location["add"] == "1" || (!location["importId"].isEmpty && location["pauseImport"] != "1"))
      if view == "suggestions", let selected = result["rows"].items.first(where:{ $0.id == location["review"] }) {
        navigate(contactsURL("/comms/customers/" + contactsID(selected["contact"].id), selected["kind"].text == "merge" ? ["review":selected.id] : ["link":"1"]))
      }
    }
    .task(id:scenePhase) {
      while scenePhase == .active && api.isActive {
        do { try await Task.sleep(nanoseconds:15_000_000_000) } catch { return }
        if canPoll { await poll() }
      }
    }
    .sheet(isPresented: $createPerson) {
      if let authority {
        ContactsRecordEditor(api: api, authority: authority, contact: .null, listID: list) { route in
          createPerson = false
          if let route { navigate(route) }
        }
      }
    }
    .sheet(isPresented: $importing) {
      NavigationStack {
        ContactsImport(api: api, location: location, lists: lists, authority:authority ?? .null) { route in
          importing = false
          if route != location.updating([:], paging: true) { navigate(route) }
        }
      }
    }
    .alert(contactsText(editingList == "new" ? "lists.new.title" : "lists.rename.label"), isPresented: Binding(get: { !editingList.isEmpty }, set: { if !$0 { editingList = "" } })) {
      TextField(contactsText("lists.new.name"), text: $name)
      Button(contactsText("fields.cancel"), role: .cancel) {}
      Button(contactsText("fields.save")) {
        let new = editingList == "new"
        run {
          let saved = try await api.get("/api/v1/comms/contact-lists" + (new ? "" : "/" + contactsID(list)), new ? "POST" : "PATCH", ["name": name])
          if new && member != .null {
            lists.append(saved)
            try await api.get("/api/v1/comms/contact-lists/" + contactsID(saved.id) + "/members", "POST", ["recordIds":[member["recordId"].text]])
            member = .null
          }
          segment("people", list: saved.id)
        }
      }.disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || nameTaken)
    } message: {
      if nameTaken {
        Text(contactsFill("lists.new.taken", ["name": name.trimmingCharacters(in: .whitespacesAndNewlines)]))
      }
    }
    .confirmationDialog(contactsText("lists.delete.body"), isPresented: $deleteList, titleVisibility: .visible) {
      Button(contactsText("lists.delete.confirm"), role: .destructive) {
        run { try await api.get("/api/v1/comms/contact-lists/" + contactsID(list), "DELETE", ["delete": true]); segment("people") }
      }
    }
  }
  /// The one thing to say, and do, where People has no rows.
  @ViewBuilder var emptyState: some View {
    let narrowed = ["q", "endpoint", "stage"].contains { !location[$0].isEmpty }
    let listName = lists.first { $0.id == list }?.label
    if view == "suggestions" {
      Text(contactsText("suggestions.empty"))
    } else if !list.isEmpty {
      if let listName {
        Text(contactsText("lists.empty"))
        if authority != nil {
          Button(contactsFill("lists.addTo", ["list": listName])) { importing = true }
        }
      } else {
        Text(contactsText("lists.gone"))
        Button(contactsText("lists.openAll")) { segment("people") }
      }
    } else if narrowed {
      Text(contactsText(view == "people" && authority != nil ? "contacts.noMatchCrm" : "contacts.noMatch"))
    } else if view == "unlinked" {
      Text(contactsText("unlinked.empty"))
    } else if authority != nil {
      Text(contactsText("contacts.empty"))
      Button(contactsText("add.title")) { importing = true }
    } else {
      let canConfigure = authorities["teams"].items.first { $0.id == team }?["canConfigure"].yes ?? false
      Text(contactsText("contacts.emptyNoCrm") + (canConfigure ? "" : " " + contactsText("create.askAdmin")))
      if canConfigure {
        Button(contactsText("create.configure")) { navigate("/admin/apps/deep-crm") }
      } else if canAddChannel {
        Button(contactsText("contacts.connectChannel")) { navigate("/comms/dashboard") }
      }
    }
  }
  /// A list name the team already uses, letter case aside.
  var nameTaken: Bool {
    let wanted = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return !wanted.isEmpty && lists.contains { row in
      row.label.trimmingCharacters(in: .whitespaces).lowercased() == wanted && (editingList == "new" || row.id != list)
    }
  }
  @ViewBuilder var filters: some View {
    if view == "suggestions" {
      Picker(contactsText("suggestions.tabs.label"), selection: Binding(get: { location["status"] == "dismissed" ? "dismissed" : "open" }, set: { update(["status":$0]) })) {
        Text(contactsText("suggestions.tabs.open")).tag("open")
        Text(contactsText("suggestions.tabs.dismissed")).tag("dismissed")
      }.pickerStyle(.segmented)
    } else {
      if view == "people" && !stages.isEmpty {
        Menu(stages.first { $0["key"].text == location["stage"] }?.label ?? contactsText("lifecycle.all")) {
          Button(contactsText("lifecycle.all")) { update(["stage":""]) }
          ForEach(stages, id: \.self) { row in Button(row.label) { update(["stage":row["key"].text, "team":team]) } }
        }
      }
      if !endpoints.isEmpty {
        Menu(endpoints.first { $0.id == location["endpoint"] }?.label ?? contactsText("contacts.columns.channels")) {
          Button(contactsText("contacts.columns.channels")) { update(["endpoint":""]) }
          ForEach(endpoints, id: \.id) { row in Button(row.label) { update(["endpoint":row.id]) } }
        }
      }
      if view == "unlinked" || authority == nil {
        Picker(contactsText("contacts.sort.label"), selection: Binding(get: { location["sort"] == "name" ? "name" : "lastSeen" }, set: { update(["sort":$0]) })) {
          Text(contactsText("contacts.sort.lastSeen")).tag("lastSeen")
          Text(contactsText("contacts.sort.name")).tag("name")
        }
      }
    }
  }
  @ViewBuilder func contactRow(_ row: ChatValue) -> some View {
    let record = row["record"]
    let key = record != .null ? record["key"] : row["kind"].text == "missing" ? row["key"] : row["recordLink"]["key"]
    let target = record != .null || row["recordLink"]["status"].text == "ready" ? personRoute(key) : "/comms/customers/" + contactsID(row.id)
    HStack {
      if row["kind"].text != "missing" {
        ClientsFace(api:api, name:record != .null ? record.label : row.label, path:row["pictureUrl"].text,
          mark: row["channels"].items.first.map { commsProviderMark($0["provider"].text) })
      }
      Button {
        navigate(target)
      } label: {
        VStack(alignment: .leading) {
          Text(record != .null ? record.label : row["kind"].text == "missing" ? contactsText("contacts.unavailable") : row.label)
          let detail = [row["email"].text, row["phone"].text, record["emails"].items.first?.text ?? "", record["phones"].items.first?.text ?? "", record["lifecycle"].text, row["lifecycle"].text].filter { !$0.isEmpty }
          if row["kind"].text != "missing" {
            Text(contactsChannels(row)).font(.caption).foregroundStyle(.secondary)
          }
          if !detail.isEmpty { Text(detail.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary) }
          let forms = row["forms"].items.map(\.text)
          if !forms.isEmpty {
            Text(contactsFill("lists.cameThrough", ["forms": forms.joined(separator: ", ")]))
              .font(.caption).foregroundStyle(.secondary)
          }
          if let match = suggestions.first(where:{ $0["contact"].id == row.id && $0["kind"].text == "link" }) {
            Text(contactsText("assignment.suggested") + " · " + match["record"].label).font(.caption)
          }
        }
      }.disabled(row["kind"].text == "missing")
      Spacer()
      if row["openConversations"].count > 0 {
        Button(String(row["openConversations"].count)) { navigate(contactsURL("/comms/inbox", ["view":"all","contact":row.id])) }
          .accessibilityLabel(contactsText("contacts.openConversations").replacingOccurrences(of:"{{count}}",with:String(row["openConversations"].count)))
      }
      if !key["recordId"].text.isEmpty {
        Menu {
          if !list.isEmpty {
            Button(contactsText("lists.remove"), role: .destructive) { membership(list, key, false) }
          } else {
            ForEach(lists, id: \.id) { group in Button(group.label) { membership(group.id, key, true) } }
            Button(contactsText("lists.new.title")) { member = key; name = ""; editingList = "new" }
          }
        } label: { Image(systemName: "list.bullet").frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()).accessibilityLabel(contactsText("lists.addOne.action")) }
      } else if row["kind"].text == "contact" && authority != nil {
        Menu {
          Button(contactsText("unlinked.create")) { navigate(target + "?create=person") }
          Button(contactsText("unlinked.link")) { navigate(target + "?link=1") }
        } label: { Image(systemName: "ellipsis.circle").frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()).accessibilityLabel(contactsText("contact.title")) }
      }
    }.buttonStyle(.borderless)
  }
  func membership(_ id: String, _ key: ChatValue, _ add: Bool) {
    run {
      try await api.get("/api/v1/comms/contact-lists/" + contactsID(id) + "/members", add ? "POST" : "DELETE", ["recordIds":[key["recordId"].text]])
      await load()
    }
  }
  func suggestion(_ row: ChatValue) -> some View {
    ContactsSuggestionCard(api: api, suggestion: row, managed: managed, review: {
      navigate(contactsURL("/comms/customers/" + contactsID(row["contact"].id),
        row["kind"].text == "merge" ? ["review": row.id] : ["link": "1"]))
    }, answer: { action in
      run {
        try await api.get("/api/v1/comms/contact-suggestions/" + contactsID(row.id) + "/" + action, "POST",
          [action: true])
        await load()
      }
    })
  }
  var page: Int { max(0, Int(location["page"]) ?? 0) }
  @ViewBuilder var paging: some View {
    let meta = result["meta"]
    let forwardOnly = list.isEmpty && view == "people"
    let previous = forwardOnly || view == "suggestions" ? page > 0 : !meta["prevCursor"].text.isEmpty
    let next = view == "suggestions" ? page + 1 < result["pageCount"].count : meta["hasMore"].yes && !meta["nextCursor"].text.isEmpty
    if previous || next {
      HStack {
        Button(contactsText("common.pagination.previous")) {
          if forwardOnly && location.trail.count != page - 1 { navigate(location.pageURL(0, cursor:"")) }
          else { navigate(location.pageURL(max(0,page-1), cursor: forwardOnly ? location.trail.last ?? "" : meta["prevCursor"].text, direction: forwardOnly || view == "suggestions" ? "" : "backward", trail:Array(location.trail.dropLast()))) }
        }.disabled(!previous)
        Spacer()
        Button(contactsText("common.pagination.next")) {
          let trail = forwardOnly && !location["cursor"].isEmpty ? location.trail + [location["cursor"]] : []
          navigate(location.pageURL(page+1, cursor:meta["nextCursor"].text, trail:trail))
        }.disabled(!next)
      }.buttonStyle(.borderless)
    }
  }
  @MainActor func run(_ operation: @escaping @MainActor () async throws -> Void) {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do { try await operation() } catch { self.error = contactsRefusal(error, "contacts.unavailable") }
    }
  }
  private var directoryPath: String {
    var query = ["teamId": team, "limit": location["limit"].isEmpty ? "25" : location["limit"]]
    if view == "suggestions" {
      query["status"] = location["status"] == "dismissed" ? "dismissed" : "open"
      query["page"] = String(page + 1)
      return contactsURL("/api/v1/comms/contact-suggestions", query)
    }
    if list.isEmpty {
      query.merge(["view": view, "q": location["q"], "endpointId": location["endpoint"],
        "sort": location["sort"] == "name" ? "name" : "", "stage": view == "people" ? location["stage"] : ""]) { _, v in v }
    } else { query["teamId"] = nil; query["listId"] = list }
    query["cursor"] = location["cursor"]
    query["direction"] = location["direction"]
    return contactsURL("/api/v1/comms/contacts", query)
  }
  func readDirectory() async throws -> ChatValue {
    try await api.get(directoryPath, forceNetwork: view != "suggestions")
  }
  var canPoll: Bool {
    scenePhase == .active && api.isActive && !busy && editingList.isEmpty && !createPerson && !importing && !deleteList &&
      (location["team"].isEmpty || location["team"] == api.teamID)
  }
  @MainActor func poll() async {
    let version = readVersion
    let wantPreview = !preview.isEmpty || (view == "people" && list.isEmpty && location["stage"].isEmpty && authority != nil)
    let previewURL = contactsURL("/api/v1/comms/contacts", [
      "view": "unlinked", "limit": "5", "teamId": team, "q": location["q"], "endpointId": location["endpoint"],
    ])
    do {
      async let rowsRead = readDirectory()
      async let listsRead = try? api.get("/api/v1/comms/contact-lists", forceNetwork: true)
      async let previewRead: ChatValue? = wantPreview ? (try await api.get(previewURL, forceNetwork: true)) : nil
      let (rows, freshListsValue, freshPreview) = try await (rowsRead, listsRead, previewRead)
      try Task.checkCancellation()
      guard canPoll && version == readVersion else { return }
      if result == .null { error = "" }
      result = rows
      if let freshListsValue { lists = freshListsValue["lists"].items }
      if let freshPreview {
        preview = freshPreview["rows"].items; previewTotal = freshPreview["meta"]["total"].count
      }
    } catch {
      if !Task.isCancelled && canPoll && version == readVersion {
        let status = (error as? ChatFailure)?.status ?? 0
        if status == 403 || status == 404 || status == 410 || result == .null {
          result = .null; preview = []; suggestions = []
        }
        self.error = contactsRefusal(error, "contacts.refreshFailed")
      }
    }
  }
  @MainActor func load() async {
    error = ""
    if result == .null, let cachedDir = api.cachedGet(directoryPath) { result = cachedDir }
    if let cachedLists = api.cachedGet("/api/v1/comms/contact-lists") { lists = cachedLists["lists"].items }
    if let cachedAuth = api.cachedGet("/api/v1/comms/crm-authorities") { authorities = cachedAuth }
    if list.isEmpty && view != "suggestions" {
      if let cachedEndpoints = api.cachedGet("/api/v1/comms/endpoints") {
        endpoints = cachedEndpoints["endpoints"].items.filter { $0["teamId"].text == team }
        canAddChannel = !cachedEndpoints["availableMailboxes"].items.isEmpty
      }
      if view == "people", let cachedStages = api.cachedGet(contactsURL("/api/v1/comms/overview/stages", ["teamId": team])) {
        stages = cachedStages["stages"].items
      }
    }
    do {
      readVersion += 1
      let needFilters = list.isEmpty && view != "suggestions"
      let needStages = needFilters && view == "people"
      let needManaged = view == "suggestions"
      let stagesURL = contactsURL("/api/v1/comms/overview/stages", ["teamId": team])
      async let dirRead = readDirectory()
      async let authRead = api.get("/api/v1/comms/crm-authorities", forceNetwork: true)
      async let listsRead = api.get("/api/v1/comms/contact-lists", forceNetwork: true)
      async let endpointsRead: ChatValue? = needFilters ? (try await api.get("/api/v1/comms/endpoints", forceNetwork: true)) : nil
      async let stagesRead: ChatValue? = needStages ? (try await api.get(stagesURL, forceNetwork: true)) : nil
      async let managedRead: Set<String>? = needManaged ? await contactsManaged(api) : nil
      let (freshResult, freshAuth, freshLists, freshEndpoints, freshStages, freshManaged) =
        try await (dirRead, authRead, listsRead, endpointsRead, stagesRead, managedRead)
      result = freshResult
      authorities = freshAuth
      lists = freshLists["lists"].items
      if let freshManaged { managed = freshManaged }
      if let freshEndpoints {
        endpoints = freshEndpoints["endpoints"].items.filter { $0["teamId"].text == team }
        canAddChannel = !freshEndpoints["availableMailboxes"].items.isEmpty
      }
      if let freshStages { stages = freshStages["stages"].items }
      let activeAuthority = freshAuth["authorities"].items.first { $0["teamId"].text == team }
      let needPreview = needStages && location["stage"].isEmpty && activeAuthority != nil
      let catalogPath = activeAuthority.map {
        "/api/v1/comms/crm-profiles/" + contactsID($0["provider"].text) + "/" + contactsID(api.teamID) + "/catalog"
      }
      let previewURL = contactsURL("/api/v1/comms/contacts", [
        "view": "unlinked", "limit": "5", "teamId": team, "q": location["q"], "endpointId": location["endpoint"],
      ])
      async let catalogRead: ChatValue? = catalogPath != nil ? (try? await api.get(catalogPath!, forceNetwork: true)) : nil
      async let previewRead: ChatValue? = needPreview ? (try await api.get(previewURL, forceNetwork: true)) : nil
      let (catalog, freshPreview) = try await (catalogRead, previewRead)
      if activeAuthority != nil {
        personObject = catalog?["objects"].items.first { $0["key"].text == "person" }?.id ?? ""
      }
      if let freshPreview {
        preview = freshPreview["rows"].items; previewTotal = freshPreview["meta"]["total"].count
      }
      if needFilters && (view == "unlinked" ? result["rows"].items : preview).contains(where: { $0["hasOpenSuggestion"].yes }) {
        suggestions = try await api.get(contactsURL("/api/v1/comms/contact-suggestions", [
          "teamId": team, "status": "open", "limit": "100", "page": "1",
        ]), forceNetwork: true)["rows"].items
      }
    } catch { if !Task.isCancelled { self.error = contactsRefusal(error, "contacts.loadFailed") } }
  }
}

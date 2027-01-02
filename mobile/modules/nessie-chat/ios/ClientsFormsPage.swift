import SwiftUI

private let formsRoute = "/comms/contact-forms"
let formsAPI = "/api/v1/comms/contact-forms"
let formsLanguages = ["en-GB", "en-US", "cs", "de", "es", "fr", "it"]

func formsText(_ key: String) -> String { localizedText(key, table: "ClientsForms") }

func formsString(_ key: String, _ name: String, _ value: String) -> String {
  formsText(key).replacingOccurrences(of: "{{" + name + "}}", with: value)
}

/// "Brno, South Moravian, Czechia" for a row whose form recorded it; empty when no part is known, nil when not recorded.
func publicFormPlace(_ row: ChatValue) -> String? {
  let location = row["location"]
  guard location != .null else { return nil }
  let city = location["city"].text
  let region = location["region"].text
  let country = location["country"].text
  return [city, region == city ? "" : region, chatLocale().localizedString(forRegionCode: country) ?? country]
    .filter { !$0.isEmpty }.joined(separator: ", ")
}

/// The credit the city database's licence asks for, beside a place from it.
struct PublicFormLocationCredit: View {
  var body: some View {
    if let url = URL(string: "https://db-ip.com") {
      Link(destination: url) { Text(verbatim: "IP Geolocation by DB-IP").font(.footnote) }
    }
  }
}

func formsLanguageName(_ code: String) -> String {
  Locale(identifier: code).localizedString(forIdentifier: code) ?? code
}

func formsSegment(_ value: String) -> String {
  ClientsLink.segment(value)
}

struct ClientsFormsPage: View {
  let api: ChatAPI
  let route: String
  let navigate: (String) -> Void

  var body: some View {
    let parts = URLComponents(string: route)
    let path = parts?.path.split(separator: "/") ?? []
    let query = parts?.queryItems ?? []
    if path.count == 2 {
      ClientsFormsHome(api: api, navigate: navigate)
        .id(ObjectIdentifier(api))
    } else if path.count == 3, let segment = path.last, UUID(uuidString: String(segment)) != nil {
      let id = String(segment)
      ClientsFormsDetail(api: api, id: id, query: query, navigate: navigate)
        .id(ObjectIdentifier(api).debugDescription + id)
    } else {
      Text(formsText("notFound")).navigationTitle(formsText("title"))
    }
  }
}

struct ClientsFormsProblem: View {
  let message: String
  let retry: () -> Void

  var body: some View {
    VStack(alignment: .leading) {
      Text(message).foregroundStyle(.secondary)
      Button(formsText("actions.retry"), action: retry)
    }
  }
}

private struct ClientsFormsHome: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @State private var rows: [ChatValue]?
  @State private var lists: [ChatValue] = []
  @State private var problem: String?
  @State private var creating = false
  @Environment(\.locale) private var locale

  var body: some View {
    ThemedList {
      if let problem {
        ClientsFormsProblem(message: problem) { Task { await load() } }
      } else if let rows {
        if rows.isEmpty {
          Section {
            Text(formsText("firstTime.title")).font(.headline)
            Text(formsText("firstTime.body"))
            Button(formsText("newForm")) { creating = true }
          }
        }
        ForEach(rows, id: \.id) { row in
          Button { navigate(formsRoute + "/" + row.id) } label: {
            HStack {
              VStack(alignment: .leading, spacing: 4) {
                Text(row["name"].text).font(.headline)
                Text(row["title"].text)
                if let list = lists.first(where: { $0.id == row["listId"].text }) { Text(list.label) }
                ClientsFormsStatus(form: row)
              }
              Spacer()
              Image(systemName: "chevron.right").foregroundStyle(.secondary)
            }
          }.buttonStyle(.plain)
        }
      } else { ProgressView(formsText("loading")) }
    }
    .navigationTitle(formsText("title"))
    .toolbar {
      Button { creating = true } label: { Label(formsText("newForm"), systemImage: "plus") }
    }
    .task { await load() }
    .refreshable { await load() }
    .sheet(isPresented: $creating) {
      ClientsFormsCreate(api: api, language: locale.identifier.replacingOccurrences(of: "_", with: "-")) { id in
        creating = false
        navigate(formsRoute + "/" + id)
      }
    }
  }

  private func load() async {
    problem = nil
    do {
      async let listData = api.get("/api/v1/comms/contact-lists")
      let forms = try await api.get(formsAPI)["forms"].items
      let listRows = try? await listData
      try Task.checkCancellation()
      lists = listRows?["lists"].items ?? []
      rows = forms.sorted {
        $0["createdAt"] == $1["createdAt"] ? $0.id < $1.id : $0["createdAt"].text > $1["createdAt"].text
      }
    } catch { if !Task.isCancelled { problem = formsRefusal(error, formsText("loadFailed")) } }
  }
}

private struct ClientsFormsStatus: View {
  let form: ChatValue
  var body: some View {
    let blocked = form["blocked"].text
    let counts = form["counts"]
    VStack(alignment: .leading, spacing: 3) {
      Text(formsText(blocked.isEmpty ? "status.open" : "status.blocked"))
      if !blocked.isEmpty { Text(formsText("blocked.noList")) }
      Text("\(formsText("tabs.messages")) \(counts["total"].count.formatted()) · \(formsText("submissions.filters.unread")) \(counts["unread"].count.formatted())")
      if let site = form["installation"]["origins"].items.first {
        HStack {
          Text(URL(string: site.text)?.host ?? site.text)
          if let date = chatDate(form["installation"]["lastSeenAt"].text) {
            Text(date, style: .relative)
          }
        }
      } else { Text(formsText("table.notLive")) }
    }.font(.caption).foregroundStyle(.secondary)
  }
}

private struct ClientsFormsCreate: View {
  let api: ChatAPI
  let created: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var listId = ""
  @State private var language: String
  @State private var lists: [ChatValue]?
  @State private var loadingError: String?
  @State private var problem: String?
  @State private var saving = false

  init(api: ChatAPI, language: String, created: @escaping (String) -> Void) {
    self.api = api
    self.created = created
    _language = State(initialValue: formsLanguages.contains(language) ? language : "en-GB")
  }

  var body: some View {
    NavigationStack {
      ThemedForm {
        Section {
          TextField(formsText("new.name"), text: $name)
        } footer: { Text(formsText("new.nameHelp")) }
        Section {
          if let lists {
            Picker(formsText("new.list"), selection: $listId) {
              Text(formsText("new.ownListUnnamed")).tag("")
              ForEach(lists.filter { $0["consentRequired"].yes }, id: \.id) { Text($0.label).tag($0.id) }
            }
          } else if let loadingError {
            ClientsFormsProblem(message: loadingError) { Task { await load() } }
          } else { ProgressView() }
        } footer: { Text(formsText("new.listHelp")) }
        Picker(formsText("new.language"), selection: $language) {
          ForEach(formsLanguages, id: \.self) { Text(formsLanguageName($0)).tag($0) }
        }
        if let problem { Text(problem).foregroundStyle(.red) }
      }.disabled(saving)
      .task { await load() }
      .navigationTitle(formsText("new.title"))
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(formsText("actions.cancel")) { dismiss() }.disabled(saving) }
        ToolbarItem(placement: .confirmationAction) {
          Button(formsText("new.create")) { Task { await create() } }
            .disabled(saving || lists == nil || trimmedName.isEmpty || trimmedName.count > 120)
        }
      }
    }.interactiveDismissDisabled(saving)
  }

  private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private func load() async {
    loadingError = nil
    do { lists = try await api.get("/api/v1/comms/contact-lists")["lists"].items }
    catch { if !Task.isCancelled { loadingError = formsRefusal(error, formsText("loadFailedOne")) } }
  }
  private func create() async {
    guard !saving else { return }
    saving = true
    defer { saving = false }
    do {
      let new = try await api.get(formsAPI, "POST", ["name": trimmedName, "language": language,
        "listId": listId.isEmpty ? NSNull() as Any : listId])
      if api.isActive { created(new.id) }
    } catch { problem = formsRefusal(error) }
  }
}

private struct ClientsFormsDetail: View {
  let api: ChatAPI
  let id: String
  let query: [URLQueryItem]
  let navigate: (String) -> Void
  @State private var detail = ClientsFormsDetailState()
  @State private var problem: String?
  @State private var deleting = false
  @State private var busy = false
  private var tab: String {
    let value = query.first { $0.name == "tab" }?.value ?? ""
    return ["embed", "messages"].contains(value) ? value : "form"
  }
  private var base: String { formsRoute + "/" + id }

  var body: some View {
    ThemedList {
      if let problem {
        ClientsFormsProblem(message: problem) { Task { await reload() } }
      }
      if let form = detail.form {
        ClientsFormsStatus(form: form)
        Picker(formsText("tabsLabel"), selection: Binding(get: { tab }, set: { next in
          navigate(base + (next == "form" ? "" : "?tab=" + next))
        })) {
          ForEach(["form", "embed", "messages"], id: \.self) { Text(formsText("tabs." + $0)).tag($0) }
        }.pickerStyle(.segmented)
        switch tab {
        case "embed":
          ClientsFormsPublication(api: api, form: form, previewOnly: false, navigate: navigate)
        case "messages":
          ClientsFormsMessages(api: api, form: form, query: query, navigate: navigate) { counts in
            if !busy { detail.updateSubmissionCounts(counts) }
          }
        default:
          ClientsFormsEditor(api: api, form: form, navigate: navigate, patchForm: save)
        }
      } else if problem == nil { ProgressView(formsText("loadingOne")) }
    }
    .navigationTitle(detail.form?["name"].text ?? formsText("title"))
    .toolbar {
      if detail.form != nil {
        Menu {
          if let url = api.adminOrigin?.appendingPathComponent("contact").appendingPathComponent(id) {
            Link(formsText("openPage"), destination: url)
          }
          Button(formsText("actions.delete"), role: .destructive) { deleting = true }
        } label: { Label(formsText("actions.more"), systemImage: "ellipsis.circle") }
      }
    }
    .disabled(busy)
    .task { await reload() }
    .alert(formsString("delete.title", "name", detail.form?["name"].text ?? ""), isPresented: $deleting) {
      Button(formsText("actions.cancel"), role: .cancel) {}
      Button(formsText("actions.delete"), role: .destructive) { Task { await remove() } }
    } message: { Text(formsText("delete.body")) }
  }
  private func reload() async {
    guard !busy else { return }
    let request = detail.beginRequest()
    do {
      let result = try await api.get(formsAPI + "/" + id)
      try Task.checkCancellation()
      guard request == detail.generation, api.isActive else { return }
      detail.apply(result, for: request)
      problem = nil
    } catch { if !Task.isCancelled && request == detail.generation { problem = formsRefusal(error, formsText("loadFailedOne")) } }
  }
  private func save(_ patch: [String: Any]) async throws {
    guard !busy else { throw CancellationError() }
    busy = true
    defer { busy = false }
    let request = detail.beginRequest()
    let result = try await api.get(formsAPI + "/" + id, "PATCH", patch)
    guard api.isActive else { throw CancellationError() }
    detail.apply(result, for: request)
    problem = nil
  }
  private func remove() async {
    guard !busy else { return }
    busy = true
    _ = detail.beginRequest()
    defer { busy = false }
    do {
      try await api.get(formsAPI + "/" + id, "DELETE", ["delete": true])
      if api.isActive { navigate(formsRoute) }
    } catch { problem = formsRefusal(error) }
  }
}

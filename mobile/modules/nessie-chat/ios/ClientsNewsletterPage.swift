import SwiftUI

private let newsletterHome = "/comms/newsletter"
let newsletterAPI = "/api/v1/comms/newsletter"
let newsletterLanguages = ["en-GB", "en-US", "cs", "de", "fr", "it", "es"]

func newsletterText(_ key: String, _ replacements: [String: String] = [:]) -> String {
  var text = localizedText(key, table: "ClientsNewsletter")
  if let count = replacements["count"], let n = Int(count.filter(\.isNumber)) {
    let lang = localizedText("native.languageCode", table: "ClientsNewsletter")
    let category = n == 1 || (lang == "fr" && n == 0) ? "one" : lang == "cs" && (2...4).contains(n) ? "few" : "other"
    let qualified = key + "_" + category
    let plural = localizedText(qualified, table: "ClientsNewsletter")
    if plural != qualified { text = plural }
  }
  return replacements.reduce(text) { value, pair in
    value.replacingOccurrences(of: "{{" + pair.key + "}}", with: pair.value)
      .replacingOccurrences(of: "{{" + pair.key + ", number}}", with: pair.value)
  }
}

func newsletterInstant(_ value: String) -> Date? {
  let parser = ISO8601DateFormatter()
  parser.formatOptions = [.withInternetDateTime,.withFractionalSeconds]
  return parser.date(from:value) ?? ISO8601DateFormatter().date(from:value)
}

func newsletterDate(_ value: String) -> String {
  newsletterInstant(value)?.formatted(date:.abbreviated,time:.shortened) ?? value
}

extension ChatValue {
  var newsletterJSON: Any {
    switch self {
    case .object(let object): return object.mapValues(\.newsletterJSON)
    case .array(let array): return array.map(\.newsletterJSON)
    case .string(let text): return text
    case .number(let number): return number
    case .flag(let flag): return flag
    case .null: return NSNull()
    }
  }
}

struct NewsletterLocation {
  let route: String
  var url: URLComponents { URLComponents(string: route) ?? URLComponents() }
  var path: String { url.path }
  var parts: [String] { path.split(separator: "/").map(String.init) }
  var id: String { parts.count > 3 ? parts[3] : "" }
  var isForm: Bool { parts.count == 4 && parts[2] == "forms" }
  var editor: Bool { parts.count == 5 && parts[2] == "campaigns" && parts[4] == "content" }
  var campaign: Bool { parts.count == 4 && parts[2] == "campaigns" }
  var readQuery: [String: String] {
    if path == newsletterHome {
      let tab = query("tab")
      return ["tab": ["forms", "settings"].contains(tab) ? tab : "campaigns"]
    }
    return isForm ? ["tab": query("tab", "form")] : [:]
  }
  func query(_ key: String, _ fallback: String = "") -> String {
    url.queryItems?.first(where: { $0.name == key })?.value ?? fallback
  }
  func setting(_ key: String, _ value: String) -> String {
    var updated = url
    let clear = key == "tab" ? ["status", "show", "range", "q"] : []
    var items = (url.queryItems ?? []).filter { !([key, "new", "newForm", "list"] + clear).contains($0.name) }
    if !value.isEmpty { items.append(URLQueryItem(name: key, value: value)) }
    updated.queryItems = items.isEmpty ? nil : items
    return updated.string ?? path
  }
}

@MainActor
final class NewsletterStore: ObservableObject {
  private(set) var api: ChatAPI
  @Published private(set) var location: NewsletterLocation
  private var navigate: (String) -> Void
  @Published private var loadedFor: ClientsReadKey?
  private var read = UUID()
  @Published var records: [String: ChatValue] = [:]
  @Published var loaded = false
  @Published var failedToLoad = false
  @Published var busy = false
  @Published var error: String?
  @Published var notice: String?
  init(_ api: ChatAPI, _ location: NewsletterLocation, _ navigate: @escaping (String) -> Void) {
    self.api = api
    self.location = location
    self.navigate = navigate
  }
  private(set) lazy var pictures = NewsletterPictures(self)
  var item: ChatValue { records["item"] ?? .null }
  var ready: Bool { loadedFor == key && api.isActive }
  private var key: ClientsReadKey { ClientsReadKey(grant: ClientsGrant(api), query: location.readQuery) }
  var base: String { newsletterAPI + (location.isForm ? "/forms/" : "/campaigns/") + location.id }
  func rows(_ key: String) -> [ChatValue] { records[key]?[key].items ?? [] }
  func bind(_ api: ChatAPI, route: String, navigate: @escaping (String) -> Void) {
    self.api = api
    self.navigate = navigate
    if location.route != route { location = NewsletterLocation(route: route) }
  }

  /// `quiet` is the timed reload: a failure keeps what is shown and says nothing, unless access is gone.
  func refresh(quiet: Bool = false) async {
    let api = self.api
    let location = self.location
    let base = self.base
    let scope = key
    let request = UUID()
    read = request
    failedToLoad = false
    do {
      let root = newsletterAPI
      var requests: [String: String] = [:]
      if location.path == newsletterHome {
        switch location.query("tab") {
        case "settings":
          requests = ["settings":root + "/settings", "agents":root + "/agents", "alerts":root + "/subscriber-alerts",
                      "alertAgents":root + "/subscriber-alerts/agents", "senders":root + "/senders"]
        case "forms": requests["forms"] = root + "/forms"
        default: requests["campaigns"] = root + "/campaigns"
        }
        requests["lists"] = "/api/v1/comms/contact-lists"
      } else {
        guard UUID(uuidString: location.id) != nil, location.isForm || location.campaign || location.editor else {
          throw ChatFailure(message: newsletterText("campaign.notFound"))
        }
        let item = try await api.get(base)
        var next = ["item": item]
        if location.isForm && location.query("tab", "form") == "form" {
          requests = ["senders":root + "/senders", "properties":root + "/forms/properties",
                      "lists":"/api/v1/comms/contact-lists", "settings":root + "/settings"]
        } else if location.campaign {
          if item["status"].text == "sending" {
            next["authorization"] = try? await api.get(base + "/send-authorization")
          } else if item["status"].text == "sent" {
            requests = ["report":base + "/report", "campaigns":root + "/campaigns", "lists":"/api/v1/comms/contact-lists",
                        "agents":root + "/agents", "settings":root + "/settings"]
          } else {
            requests = ["lists":"/api/v1/comms/contact-lists", "agents":root + "/agents",
                        "senders":root + "/senders", "settings":root + "/settings"]
          }
        } else if location.editor || (location.isForm && location.query("tab") == "embed") {
          requests["settings"] = root + "/settings"
        }
        for (key, path) in requests { next[key] = try await api.get(path) }
        if location.editor { try await addPictures(api, to: &next) }
        guard !Task.isCancelled, read == request, key == scope, api.isActive else { return }
        records = next
        loadedFor = scope
        loaded = true
        return
      }
      var next: [String: ChatValue] = [:]
      for (key, path) in requests { next[key] = try await api.get(path) }
      if location.query("tab") == "settings" { try await addPictures(api, to: &next) }
      guard !Task.isCancelled, read == request, key == scope, api.isActive else { return }
      records = next
      loadedFor = scope
      loaded = true
    } catch {
      guard !Task.isCancelled, read == request, key == scope, api.isActive else { return }
      failedToLoad = true
      let lost = inboxAccessLost(error)
      if lost { records = [:]; loadedFor = nil }
      if !quiet || lost { self.error = newsletterRefusal(error, loadFailure(error)) }
    }
  }
  private func loadFailure(_ error: Error) -> String {
    if (error as? ChatFailure)?.status == 404 && !location.id.isEmpty { return newsletterText("campaign.notFound") }
    return newsletterText(item["status"].text == "sent" ? "report.loadFailed" : "home.loadFailed")
  }
  func addPictures(_ api: ChatAPI, to next: inout [String: ChatValue]) async throws {
    let folder = next["settings"]?["picturesFolder"] ?? .null
    guard UUID(uuidString: folder["spaceId"].text) != nil else { return }
    let pages = try await api.get("/api/v1/knowledge/spaces/" + folder["spaceId"].text + "/page-summaries")
    next["pictures"] = .array(pages.items.filter {
      $0["kind"].text == "file" && $0["parentPageId"] == folder["pageId"] && $0["latestVersion"] != .null
        && ["image/png","image/jpeg","image/gif","image/webp"].contains($0["mime"].text)
    })
  }
  func perform(
    _ failure: String = newsletterText("errors.notSaved"), _ action: @escaping @MainActor () async throws -> Void
  ) {
    guard !busy && ready else { return }
    let scope = key
    busy = true
    Task {
      defer { busy = false }
      guard key == scope, ready else { return }
      do { try await action() }
      catch {
        if key == scope && api.isActive && !(error is CancellationError) {
          self.error = newsletterRefusal(error, failure)
        }
      }
    }
  }
  func open(_ path: String) { if api.isActive { navigate(path) } }
  func openItem(_ id: String, form: Bool = false) {
    guard UUID(uuidString: id) != nil else { return }
    open(newsletterHome + (form ? "/forms/" : "/campaigns/") + id)
  }
  func change(_ field: String, _ value: Any, path: String? = nil, method: String = "PATCH") {
    perform {
      _ = try await self.api.get(path ?? self.base, method, [field: value])
      await self.refresh()
    }
  }
}

struct ClientsNewsletterPage: View {
  let api: ChatAPI
  let route: String
  let navigate: (String) -> Void
  var body: some View {
    NewsletterScreen(api: api, route: route, navigate: navigate).id(NewsletterLocation(route: route).path)
  }
}

private struct NewsletterScreen: View {
  @ObservedObject var api: ChatAPI
  let route: String
  let navigate: (String) -> Void
  @StateObject var store: NewsletterStore
  init(api: ChatAPI, route: String, navigate: @escaping (String) -> Void) {
    self.api = api
    self.route = route
    self.navigate = navigate
    _store = StateObject(wrappedValue: NewsletterStore(api, NewsletterLocation(route: route), navigate))
  }
  private var grant: ClientsGrant { ClientsGrant(api) }
  private var request: ClientsReadKey { ClientsReadKey(grant: grant, query: ["route": route]) }
  private var ready: Bool {
    store.ready && ClientsGrant(store.api) == grant && store.location.route == route
  }
  /// Seconds between reloads, as on the web: 4 while something is going out, 30 for figures still coming in.
  private var interval: Int {
    if store.location.campaign {
      let status = store.item["status"].text
      return status == "sending" ? 4 : status == "sent" ? 30 : 0
    }
    let tab = store.location.query("tab")
    guard store.location.path == "/comms/newsletter", tab != "settings", tab != "forms" else { return 0 }
    return store.rows("campaigns").contains { $0["status"].text == "sending" } ? 4 : 30
  }
  var title: String {
    let location = NewsletterLocation(route: route)
    if location.editor { return newsletterText("setup.editEmail") }
    if ready && !store.item.label.isEmpty { return store.item.label }
    let tab = location.query("tab")
    return newsletterText(["settings", "performance", "forms"].contains(tab) ? "home.titles." + tab : "home.title")
  }
  var body: some View {
    ZStack {
      if store.loaded {
        Group {
          if store.location.editor {
            NewsletterEditor(store: store, authorized: ready)
          } else if store.location.campaign {
            NewsletterCampaign(store: store)
          } else if store.location.isForm {
            NewsletterForm(store: store)
          } else {
            NewsletterHome(store: store)
          }
        }.opacity(ready ? 1 : 0).accessibilityHidden(!ready).disabled(!ready || store.busy)
      }
      if !ready {
        if store.failedToLoad { Button(newsletterText("actions.retry")) { Task { await store.refresh() } } }
        else { ProgressView() }
      }
    }
    .navigationTitle(title)
    .overlay { if store.busy { ProgressView().padding().background(.regularMaterial, in: Capsule()) } }
    .task(id: request) {
      let sameRoute = store.location.route == route
      store.bind(api, route: route, navigate: navigate)
      if sameRoute || !store.ready { await store.refresh() }
    }
    .task(id: ready ? interval : 0) {
      while ready && interval > 0 && !Task.isCancelled {
        do { try await Task.sleep(for: .seconds(interval)) } catch { return }
        if !store.busy { await store.refresh(quiet: true) }
      }
    }
    .alert(store.error ?? store.notice ?? "", isPresented: Binding(
      get: { store.error != nil || store.notice != nil },
      set: { if !$0 { store.error = nil; store.notice = nil } }
    )) { Button(L("Dismiss")) { } }
  }
}

struct NewsletterField: View {
  let key: String
  let initial: String
  let limit: Int
  var required = false
  /// The row this field belongs to, when its own name does not say whose it is.
  var group: String?
  let save: (String) -> Void
  @State private var value = ""
  @State private var editing = false
  private var title: String { [group, key].compactMap { $0 }.map { newsletterText($0) }.joined(separator: " · ") }
  var body: some View {
    Button { value = initial; editing = true } label: {
      LabeledContent(title, value: initial)
    }
    .sheet(isPresented: $editing) {
      NavigationStack {
        ThemedForm { TextField(title, text: $value, axis: .vertical) }
        .navigationTitle(title)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(newsletterText("actions.cancel")) { editing = false } }
          ToolbarItem(placement: .confirmationAction) {
            Button(newsletterText("native.save")) { editing = false; save(value.trimmingCharacters(in: .whitespacesAndNewlines)) }
          .disabled(value.count > limit || (required && value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
          }
        }
      }
    }
  }
}

struct NewsletterChoices: View {
  let title: String
  let value: String
  let options: [(String, String)]
  let select: (String) -> Void
  var body: some View {
    Picker(newsletterText(title), selection: Binding(get: { value }, set: select)) {
      ForEach(options, id: \.0) { Text($0.1).tag($0.0) }
    }
  }
}

func newsletterNullable(_ value: String) -> Any { value.isEmpty ? NSNull() as Any : value as Any }

@MainActor func newsletterTabs(_ store: NewsletterStore, _ options: [(String, String)], _ fallback: String) -> some View {
  NewsletterChoices(title: "home.title", value: store.location.query("tab", fallback),
    options: options.map { ($0.0, newsletterText($0.1)) }) {
      store.open(store.location.setting("tab", $0))
    }
}

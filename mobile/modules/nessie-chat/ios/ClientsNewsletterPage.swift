import SwiftUI

private let newsletterHome = "/comms/newsletter"
let newsletterAPI = "/api/comms/newsletter"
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
  func changing(_ key: String, to value: ChatValue) -> ChatValue {
    guard case .object(var fields) = self else { return self }
    fields[key] = value
    return .object(fields)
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
  let api: ChatAPI
  let location: NewsletterLocation
  let navigate: (String) -> Void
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
  var item: ChatValue { records["item"] ?? .null }
  var base: String { newsletterAPI + (location.isForm ? "/forms/" : "/campaigns/") + location.id }
  func rows(_ key: String) -> [ChatValue] { records[key]?[key].items ?? [] }
  func refresh() async {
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
        requests["lists"] = "/api/comms/contact-lists"
      } else {
        guard UUID(uuidString: location.id) != nil, location.isForm || location.campaign || location.editor else {
          throw ChatFailure(message: newsletterText("campaign.notFound"))
        }
        let item = try await api.get(base)
        var next = ["item": item]
        if location.isForm && location.query("tab", "form") == "form" {
          requests = ["senders":root + "/senders", "properties":root + "/forms/properties",
                      "lists":"/api/comms/contact-lists", "settings":root + "/settings"]
        } else if location.campaign {
          if item["status"].text == "sending" {
            next["authorization"] = try? await api.get(base + "/send-authorization")
          } else if item["status"].text == "sent" {
            requests = ["report":base + "/report", "campaigns":root + "/campaigns", "lists":"/api/comms/contact-lists",
                        "agents":root + "/agents", "settings":root + "/settings"]
          } else {
            requests = ["lists":"/api/comms/contact-lists", "agents":root + "/agents",
                        "senders":root + "/senders", "settings":root + "/settings"]
          }
        } else if location.editor || (location.isForm && location.query("tab") == "embed") {
          requests["settings"] = root + "/settings"
        }
        for (key, path) in requests { next[key] = try await api.get(path) }
        if location.editor { try await addPictures(to: &next) }
        try Task.checkCancellation()
        records = next
        loaded = true
        return
      }
      var next: [String: ChatValue] = [:]
      for (key, path) in requests { next[key] = try await api.get(path) }
      if location.query("tab") == "settings" { try await addPictures(to: &next) }
      try Task.checkCancellation()
      records = next
      loaded = true
    } catch {
      if !Task.isCancelled && api.isActive { failedToLoad = true; self.error = error.localizedDescription }
    }
  }
  private func addPictures(to next: inout [String: ChatValue]) async throws {
    let folder = next["settings"]?["picturesFolder"] ?? .null
    guard UUID(uuidString: folder["spaceId"].text) != nil else { return }
    let pages = try await api.get("/api/knowledge-base/spaces/" + folder["spaceId"].text + "/page-summaries")
    next["pictures"] = .array(pages.items.filter {
      $0["kind"].text == "file" && $0["parentPageId"] == folder["pageId"] && $0["latestVersion"] != .null
        && ["image/png","image/jpeg","image/gif","image/webp"].contains($0["mime"].text)
    })
  }
  func perform(_ action: @escaping @MainActor () async throws -> Void) {
    guard !busy && api.isActive else { return }
    busy = true
    Task {
      defer { busy = false }
      do { try await action() }
      catch { if api.isActive { self.error = error.localizedDescription } }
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
    NewsletterScreen(api: api, route: route, navigate: navigate).id(route + api.generation + api.teamID)
  }
}

private struct NewsletterScreen: View {
  @StateObject var store: NewsletterStore
  init(api: ChatAPI, route: String, navigate: @escaping (String) -> Void) {
    _store = StateObject(wrappedValue: NewsletterStore(api, NewsletterLocation(route: route), navigate))
  }
  var title: String {
    if store.location.editor { return newsletterText("setup.editEmail") }
    if !store.item.label.isEmpty { return store.item.label }
    let tab = store.location.query("tab")
    return newsletterText(["settings", "performance", "forms"].contains(tab) ? "home.titles." + tab : "home.title")
  }
  var body: some View {
    Group {
      if !store.loaded {
        if store.failedToLoad { Button(newsletterText("actions.retry")) { Task { await store.refresh() } } }
        else { ProgressView() }
      } else if store.location.editor {
        NewsletterEditor(store: store)
      } else if store.location.campaign {
        NewsletterCampaign(store: store)
      } else if store.location.isForm {
        NewsletterForm(store: store)
      } else {
        NewsletterHome(store: store)
      }
    }
    .navigationTitle(title)
    .disabled(store.busy)
    .overlay { if store.busy { ProgressView().padding().background(.regularMaterial, in: Capsule()) } }
    .task { await store.refresh() }
    .task(id: store.item["status"].text) {
      while store.item["status"].text == "sending" && !Task.isCancelled {
        do { try await Task.sleep(for: .seconds(4)) } catch { return }
        if !store.busy { await store.refresh() }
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
  let save: (String) -> Void
  @State private var value = ""
  @State private var editing = false
  var body: some View {
    Button { value = initial; editing = true } label: {
      LabeledContent(newsletterText(key), value: initial)
    }
    .sheet(isPresented: $editing) {
      NavigationStack {
        Form { TextField(newsletterText(key), text: $value, axis: .vertical) }
        .navigationTitle(newsletterText(key))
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

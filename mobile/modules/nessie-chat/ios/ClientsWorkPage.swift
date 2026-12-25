import SwiftUI

func workText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "ClientsWork")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

/// `key_one`, `key_few` or `key_other` for a count, in the language the app speaks.
func workCount(_ key: String, _ count: Int) -> String {
  let language = chatLocale().language.languageCode?.identifier
  let form = count == 1 ? "_one" : language == "cs" && (2...4).contains(count) ? "_few" : "_other"
  return workText(key + form, ["count": count.formatted(.number.locale(chatLocale()))])
}

func workSegment(_ value: String) -> String {
  ClientsLink.segment(value)
}

struct WorkRoute {
  private let components: URLComponents
  init(_ route: String) { components = URLComponents(string: route) ?? URLComponents() }
  var path: String { components.path }
  func values(_ name: String) -> [String] {
    (components.queryItems ?? []).filter { $0.name == name }.compactMap(\.value)
  }
  func value(_ name: String, _ fallback: String = "") -> String { values(name).first ?? fallback }
  func page(_ name: String) -> Int { max(1, Int(value(name)) ?? 1) }
  func updating(_ updates: [String: String], trail: [String]? = nil) -> String {
    var copy = components
    var items = (copy.queryItems ?? []).filter { updates[$0.name] == nil && !(trail != nil && $0.name == "trail") }
    items += updates.sorted { $0.key < $1.key }.compactMap { key, value in
      value.isEmpty ? nil : URLQueryItem(name: key, value: value)
    }
    items += (trail ?? []).map { URLQueryItem(name: "trail", value: $0) }
    copy.queryItems = items.isEmpty ? nil : items
    // Form-query parsers interpret an unescaped plus as a space.
    copy.percentEncodedQuery = copy.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
    return copy.string ?? path
  }
}

struct ClientsWorkPage: View {
  let api: ChatAPI
  let route: String
  let navigate: (String) -> Void

  var body: some View {
    let location = WorkRoute(route)
    Group {
      if location.path == "/comms/dashboard" {
        WorkDashboard(api: api, route: location, navigate: navigate)
      } else if location.path == "/comms/tasks" {
        WorkTasks(api: api, route: location, navigate: navigate)
      } else {
        WorkTaskDetail(api: api, route: location, navigate: navigate)
      }
    }
    .id(ObjectIdentifier(api.drafts).debugDescription + location.path)
  }
}

/// Each dashboard section can fail and retry independently. Bind displayed data
/// to its request so a route change cannot briefly show the old team's rows.
struct WorkRead<Content: View>: View {
  let api: ChatAPI
  let path: String
  var errorKey = "tasks.loadFailed"
  /// What stands in for the content when a refusal means this is something else.
  var otherwise: (Error) -> AnyView? = { _ in nil }
  @ViewBuilder let content: (ChatValue) -> Content
  @State private var result: (ClientsReadKey, Result<ChatValue, Error>)?

  var body: some View {
    let key = ClientsReadKey(grant: ClientsGrant(api), query: ["path": path])
    let cached = api.cachedGet(path)
    Group {
      if let result, result.0 == key {
        switch result.1 {
        case .success(let value): content(value)
        case .failure(let error):
          if let other = otherwise(error) {
            other
          } else if let cached {
            content(cached)
          } else {
            VStack(alignment: .leading) {
              Text(workText(errorKey))
              Button(workText("common.retry")) { self.result = nil }
            }
          }
        }
      } else if let cached {
        content(cached)
      } else {
        ProgressView(workText("common.loading"))
      }
    }
    .task(id: key) {
      do {
        let value = try await api.get(path, forceNetwork: true)
        try Task.checkCancellation()
        if api.isActive { result = (key, .success(value)) }
      } catch {
        if !Task.isCancelled && api.isActive { result = (key, .failure(error)) }
      }
    }
  }
}

struct WorkPager: View {
  let page: Int
  let count: Int
  let change: (Int) -> Void
  var body: some View {
    if count > 1 {
      HStack {
        Button { change(page - 1) } label: { Image(systemName: "chevron.left").frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
          .accessibilityLabel(workText("common.pagination.previous")).disabled(page <= 1)
        Spacer()
        Text(workText("common.pagination.pageOf", ["page": String(page), "total": String(count)]))
        Spacer()
        Button { change(page + 1) } label: { Image(systemName: "chevron.right").frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
          .accessibilityLabel(workText("common.pagination.next")).disabled(page >= count)
      }.buttonStyle(.borderless)
    }
  }
}

func workDate(_ raw: String) -> Date? {
  let format = ISO8601DateFormatter()
  format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return format.date(from: raw) ?? ISO8601DateFormatter().date(from: raw)
}

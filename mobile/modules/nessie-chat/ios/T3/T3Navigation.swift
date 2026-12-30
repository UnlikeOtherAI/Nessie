import SwiftUI

/// A Markdown link, an agent and a tool read all open through the same session route.
private struct T3ThreadKey: EnvironmentKey {
  static let defaultValue: (@MainActor (String) -> Void)? = nil
}

private struct T3AgentsKey: EnvironmentKey {
  static let defaultValue: (@MainActor () -> Void)? = nil
}

struct T3LinkedThread: Decodable, Equatable, Sendable {
  let title, project: String
  let glyph, color: String?
}

private struct T3ThreadLinksKey: EnvironmentKey {
  static let defaultValue: [String: T3LinkedThread] = [:]
}

extension EnvironmentValues {
  var t3ThreadLinks: [String: T3LinkedThread] {
    get { self[T3ThreadLinksKey.self] }
    set { self[T3ThreadLinksKey.self] = newValue }
  }

  var t3OpenThread: (@MainActor (String) -> Void)? {
    get { self[T3ThreadKey.self] }
    set { self[T3ThreadKey.self] = newValue }
  }

  var t3ShowAgents: (@MainActor () -> Void)? {
    get { self[T3AgentsKey.self] }
    set { self[T3AgentsKey.self] = newValue }
  }
}

/// A visible conversation with inline links needs one list to label them all, without fetching any child.
struct T3ThreadLinks: ViewModifier {
  let model: T3SessionModel
  let active: Bool
  @State private var labels: [String: T3LinkedThread] = [:]
  @State private var resolved: Lookup?

  private struct Lookup: Equatable {
    let epoch: Int
    let environment: String
    let links: [String]
  }

  func body(content: Content) -> some View {
    let environment = model.detail["environmentId"].text
    let links = active && model.currentRead && !environment.isEmpty ? model.drawing?.threadLinks ?? [] : []
    let lookup = Lookup(epoch: model.accessEpoch, environment: environment, links: links)
    let current = resolved?.epoch == lookup.epoch && resolved?.environment == environment && !links.isEmpty
    content.environment(\.t3ThreadLinks, current ? labels : [:])
      .task(id: lookup) {
        guard !links.isEmpty else {
          labels = [:]
          resolved = nil
          return
        }
        while model.api.isActive, !Task.isCancelled, lookup.epoch == model.accessEpoch {
          let answer = await model.labels(for: links)
          guard model.api.isActive, !Task.isCancelled, lookup.epoch == model.accessEpoch else { return }
          labels = answer
          resolved = lookup
          try? await Task.sleep(for: .seconds(30))
        }
      }
  }
}

struct T3Destination: Decodable, Sendable {
  /// A ticket presents the console only when the team list also grants access to the linked session.
  @MainActor static func ticketRoute(_ api: ChatAPI, session: ChatValue) async -> String? {
    let href = session["openUrl"].text
    guard let url = URL(string: href), T3Link(url) == .thread,
      let lists = try? await DevSnapshots.shared.fetch(api, devT3ListsPath) else { return nil }
    let fields: ChatValue = .object([
      "action": .string("session"), "screen": .string("ticket-link"),
      "ask": .object([
        "kind": .string("destination"), "href": .string(href), "executorId": session["machine"]["id"],
        "machines": lists, "locale": .string(chatLocale().identifier(.bcp47)), "request": .object([:])
      ])
    ])
    let json = try? await Task.detached(priority: .userInitiated) {
      String(decoding: try JSONSerialization.data(withJSONObject: fields.devJSON), as: UTF8.self)
    }.value
    guard let json, !Task.isCancelled else { return nil }
    let match = try? await DrawingReader.ask(json: json, for: Self.self)
    return api.isActive ? match?.route : nil
  }

  let executorId, threadId: String
  var route: String { "/dev/t3/" + ClientsLink.segment(executorId) + "/" + ClientsLink.segment(threadId) }
}

extension T3SessionModel {
  var route: String { T3Destination(executorId: executorID, threadId: threadID).route }

  private var origin: ChatValue {
    .object([
      "executorId": .string(executorID), "threadId": .string(threadID), "environmentId": detail["environmentId"]
    ])
  }

  func labels(for links: [String]) async -> [String: T3LinkedThread] {
    guard let lists = try? await DevSnapshots.shared.fetch(api, devT3ListsPath, forceNetwork: false),
      !Task.isCancelled else { return [:] }
    let answer: [String: T3LinkedThread]? = try? await ask("threadLabels", [
      "origin": origin, "machines": lists, "hrefs": .array(links.map(ChatValue.string))
    ])
    return answer ?? [:]
  }

  /// An explicitly local agent can be openable before its computer advertises it.
  func followThread(_ href: String, navigate: @escaping (String) -> Void) {
    guard detail != .null else { return }
    let epoch = accessEpoch
    linkTask?.cancel()
    linkTask = Task { @MainActor in
      var fields: [String: ChatValue] = ["href": .string(href), "origin": origin]
      var target: T3Destination? = try? await ask("destination", fields)
      if target == nil, !Task.isCancelled, epoch == accessEpoch,
        let lists = try? await DevSnapshots.shared.fetch(api, devT3ListsPath) {
        fields["machines"] = lists
        target = try? await ask("destination", fields)
      }
      guard api.isActive, epoch == accessEpoch, !Task.isCancelled else { return }
      guard let target else {
        errorKey = "detail.unavailable.source_unavailable"
        return
      }
      if target.route != route { navigate(target.route) }
    }
  }
}

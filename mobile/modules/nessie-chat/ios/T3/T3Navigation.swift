import SwiftUI

/// A Markdown link, an agent and a tool read all open through the same session route.
private struct T3ThreadKey: EnvironmentKey {
  static let defaultValue: (@MainActor (String) -> Void)? = nil
}

private struct T3AgentsKey: EnvironmentKey {
  static let defaultValue: (@MainActor () -> Void)? = nil
}

extension EnvironmentValues {
  var t3OpenThread: (@MainActor (String) -> Void)? {
    get { self[T3ThreadKey.self] }
    set { self[T3ThreadKey.self] = newValue }
  }

  var t3ShowAgents: (@MainActor () -> Void)? {
    get { self[T3AgentsKey.self] }
    set { self[T3AgentsKey.self] = newValue }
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

  /// Only a foreign environment or an unscoped link needs the team's list of computers. A newly started
  /// local agent may already be openable before the computer has advertised it in that list.
  func followThread(_ href: String, navigate: @escaping (String) -> Void) {
    guard detail != .null else { return }
    let epoch = accessEpoch
    let origin: ChatValue = .object([
      "executorId": .string(executorID), "threadId": .string(threadID), "environmentId": detail["environmentId"]
    ])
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

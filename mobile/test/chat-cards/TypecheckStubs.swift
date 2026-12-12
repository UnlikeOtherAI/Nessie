import SwiftUI

// Stand-ins for the parts of the nessie-chat module that need the full app (Expo, the A2UI package, the
// network client), so the card sources can be type-checked against the iOS SDK on their own.

final class ChatPalette: ObservableObject {
  var surface: Color { .white }
  var text: Color { .primary }
  var textMuted: Color { .secondary }
  var divider: Color { .gray }
  var controlSurface: Color { .gray }
  var link: Color { .blue }
  var danger: Color { .red }
  var warning: Color { .orange }
  var contentAccent: Color { .blue }
  var contentOnAccent: Color { .white }
}

final class ChatAPI: ObservableObject {
  func get(_ path: String, _ method: String = "GET", _ body: [String: Any]? = nil) async throws -> ChatValue {
    .null
  }
}

struct ChatMarkdown: View {
  let text: String
  var body: some View { Text(text) }
}

struct ChatFile: View {
  let api: ChatAPI
  let file: ChatValue
  var body: some View { EmptyView() }
}

struct BasicChatSurface {
  let id = ""
  init?(_ envelope: ChatValue) { nil }
}

struct BasicChatCard: View {
  let surface: BasicChatSurface
  let openInWeb: (() -> Void)?
  var body: some View { EmptyView() }
}

func chatDate(_ text: String) -> Date? { nil }
func L(_ key: String) -> String { key }

private struct OpenMessagePresenter: EnvironmentKey {
  static let defaultValue: (String) -> Void = { _ in }
}

extension EnvironmentValues {
  var openMessagePresenter: (String) -> Void {
    get { self[OpenMessagePresenter.self] }
    set { self[OpenMessagePresenter.self] = newValue }
  }
}

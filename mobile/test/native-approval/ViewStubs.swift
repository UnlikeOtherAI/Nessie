import SwiftUI

// Just enough of the surrounding chat module for the approval views to be type-checked on their own.

func L(_ key: String) -> String { key }

final class ChatPalette: ObservableObject {
  var contentAccent: Color { .accentColor }
  var divider: Color { .secondary }
  var controlSurface: Color { .secondary }
  var link: Color { .accentColor }
  var warning: Color { .orange }
  var danger: Color { .red }
  var textMuted: Color { .gray }
  var text: Color { .primary }
}

final class ChatAPI: ObservableObject {
  let userID = ""
  let teamID = ""
  @discardableResult
  func get(_ path: String, _ method: String = "GET", _ body: [String: Any]? = nil) async throws -> ChatValue { .null }
  func bytes(_ path: String) async throws -> Data { Data() }
}

struct ChatMarkdown: View {
  let text: String
  var body: some View { Text(text) }
}

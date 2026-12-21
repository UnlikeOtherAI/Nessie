import NessieUI
import SwiftUI

typealias ChatAction = (String, String) -> Void

final class ChatPalette: ObservableObject {
  var conversationTheme: NessieTheme { .builtIn(.light) }
  var conversationStrings: NessieStrings { NessieStrings() }
}

final class ChatSessions {
  static let shared = ChatSessions()
  var sessions: [String: ChatAPI] = [:]
}

@MainActor
final class ChatAvatarStore {
  static let shared = ChatAvatarStore()
  func image(_ api: ChatAPI, paths: [String]) async -> UIImage? { nil }
}

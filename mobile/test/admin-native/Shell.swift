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

// The full simulator build links the shared Clients mail and Channels file viewers.
struct ClientsNativeHTMLView: View {
  let html: String
  let remoteImages: Bool
  var body: some View { EmptyView() }
}

struct MailPlainTextMessageView: View {
  let text: String
  var body: some View { EmptyView() }
}

struct ChatFile: View {
  let api: ChatAPI
  let file: ChatValue
  var body: some View { EmptyView() }
}

// The full app uses the translated email formatting commands from ClientsOutreachRichEditor.
extension NessieRichTextLabels {
  static var reach: NessieRichTextLabels {
    NessieRichTextLabels(command: { $0.rawValue }, linkURL: "", save: "", format: "", attach: "")
  }
}

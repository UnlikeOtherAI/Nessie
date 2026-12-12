import SwiftUI

// Stand-ins for the parts of the nessie-chat module that need the full app (Expo, the network client, the
// palette), so the companion cards can be type-checked against the iOS SDK on their own:
//   swiftc -typecheck -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -target arm64-apple-ios17.0-simulator \
//     TypecheckStubs.swift ../../modules/nessie-chat/ios/{ChatWire,ChatCardShell,NativeCardSupport,NativeCompanionPlans,NativeCompanionSupport,NativeResearchActions,NativeOutcomeCard,NativeWorkflowRunCard,NativeConnectCards}.swift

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
  let userID = ""
  @discardableResult
  func get(_ path: String, _ method: String = "GET", _ body: [String: Any]? = nil) async throws -> ChatValue {
    .null
  }
  func bytes(_ path: String) async throws -> Data { Data() }
}

struct ChatMarkdown: View {
  let text: String
  var body: some View { Text(text) }
}

func L(_ key: String) -> String { key }

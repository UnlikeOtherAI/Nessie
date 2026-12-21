import NessieUI
import SwiftUI

typealias ChatAction = (String, String) -> Void
func localizedText(_ key: String, table: String) -> String { key }
func chatLocale() -> Locale { Locale(identifier: "en-GB") }
func workDate(_ raw: String) -> Date? { ISO8601DateFormatter().date(from: raw) }

final class ChatPalette: ObservableObject {
  let conversationTheme = NessieTheme.light
  let conversationStrings = NessieStrings()
  var textMuted: Color { .secondary }
  var danger: Color { .red }
}

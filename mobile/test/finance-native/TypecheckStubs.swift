import NessieUI
import SwiftUI

typealias ChatAction = (String, String) -> Void
func localizedText(_ key: String, table: String) -> String {
  Bundle.main.localizedString(forKey: key, value: key, table: table)
}
func chatLocale() -> Locale { Locale(identifier: Bundle.main.preferredLocalizations.first ?? "en-GB") }
func workDate(_ raw: String) -> Date? { ISO8601DateFormatter().date(from: raw) }

// Existing Clients form is hosted by the app. Compile the Finance call against its public initializer.
struct RecordsScope {
  let kind: String
  let provider: String
  let team: String
  let object: String
  var profile: String { "" }
  var base: String { "" }
}

struct RecordsForm: View {
  let api: ChatAPI
  let scope: RecordsScope
  let catalog: ChatValue
  let record: ChatValue
  let suppliedSchema: ChatValue
  let title: String
  var initial: [String: ChatValue] = [:]
  var context = "directory"
  let done: (String, String) -> Void
  var body: some View { EmptyView() }
}

// The media player reads through the voice call module, which this check does not load.
extension View {
  func filePreview(_ url: Binding<URL?>, api: ChatAPI) -> some View { self }
}

// PhoneStackCoreScreens sets it on the view in the iPad's list column.
extension EnvironmentValues {
  var nativeListColumn: Bool { false }
}

final class ChatPalette: ObservableObject {
  let conversationTheme = NessieTheme.light
  let conversationStrings = NessieStrings()
  var textMuted: Color { .secondary }
  var danger: Color { .red }
}

// ConversationAppearance gives a page the colours of the person's theme.
extension View {
  func nessieAppearance(_ palette: ChatPalette) -> some View { self }
}

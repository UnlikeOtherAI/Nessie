import SwiftUI

// The Dev screens draw with these parts of the app. The type check stands in for
// them so it need not load the conversations, the Clients sections or the shell.
typealias ChatAction = (String, String) -> Void

struct NativeAdminPage<Catalog: View>: View {
  let api: ChatAPI
  let action: ChatAction
  @ViewBuilder let catalog: () -> Catalog
  var body: some View { catalog() }
}

func localizedText(_ key: String, table: String) -> String { key }
func chatLocale() -> Locale { Locale(identifier: "en-GB") }
func workDate(_ raw: String) -> Date? { ISO8601DateFormatter().date(from: raw) }

final class ChatPalette: ObservableObject {
  func color(_ key: String, default fallback: Color) -> Color { fallback }
  var text: Color { .primary }
  var textMuted: Color { .secondary }
  var link: Color { .accentColor }
  var danger: Color { .red }
  var warning: Color { .orange }
  var divider: Color { .gray }
  var controlSurface: Color { .gray }
  var contentAccent: Color { .accentColor }
  var contentScheme: ColorScheme { .light }
}

struct ClientsGrant: Hashable {
  private let client: ObjectIdentifier
  init(_ api: ChatAPI) { client = ObjectIdentifier(api) }
}

struct ClientsReadKey: Equatable {
  let grant: ClientsGrant
  var query: [String: String] = [:]
}

private struct ClientsPageVisibility: EnvironmentKey { static let defaultValue = false }

extension EnvironmentValues {
  var nativeClientsPageVisible: Bool {
    get { self[ClientsPageVisibility.self] }
    set { self[ClientsPageVisibility.self] = newValue }
  }
}

struct ClientsUnavailableView: View {
  var body: some View { EmptyView() }
}

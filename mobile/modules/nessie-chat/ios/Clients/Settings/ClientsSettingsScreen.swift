import SwiftUI

/// Saved replies, email tracking, translation and the Clients introduction: `/comms/saved-replies`, `/comms/email-tracking`, `/comms/translation-settings`, `/compose/clients-intro`.
///
/// Strings for this section live in `ClientsSettings.xcstrings` beside this file: `LC(.settings, key)` with the key written as a string literal.
struct ClientsSettingsScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

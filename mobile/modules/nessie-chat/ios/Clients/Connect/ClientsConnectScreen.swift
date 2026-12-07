import SwiftUI

/// Adding a customer channel: `/comms/accounts/connect` and the Inbox "+" sheet (`/compose/clients-channel`).
///
/// Strings for this section live in `ClientsConnect.xcstrings` beside this file: `LC(.connect, key)` with the key written as a string literal.
struct ClientsConnectScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

import SwiftUI

/// What agents prepared for a person to send: `/comms/outbox`, `/comms/outbox/:itemId`.
///
/// Strings for this section live in `ClientsOutbox.xcstrings` beside this file: `LC(.outbox, key)` with the key written as a string literal.
struct ClientsOutboxScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

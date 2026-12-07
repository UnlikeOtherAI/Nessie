import SwiftUI

/// The Clients inbox and customer conversations: `/comms/inbox`, `/comms/conversations/:id`, `/comms/conversations/:id/client`.
///
/// Strings for this section live in `ClientsInbox.xcstrings` beside this file: `LC(.inbox, key)` with the key written as a string literal.
struct ClientsInboxScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

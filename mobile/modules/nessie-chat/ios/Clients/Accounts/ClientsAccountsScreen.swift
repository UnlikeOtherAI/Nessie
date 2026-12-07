import SwiftUI

/// The team's customer channels and their activity: `/comms/accounts`, `/comms/accounts/:id`, `/comms/accounts/:id/activity/...`.
///
/// Strings for this section live in `ClientsAccounts.xcstrings` beside this file: `LC(.accounts, key)` with the key written as a string literal.
struct ClientsAccountsScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

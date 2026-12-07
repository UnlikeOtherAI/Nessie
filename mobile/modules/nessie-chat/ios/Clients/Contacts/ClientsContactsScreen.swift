import SwiftUI

/// People, stages, lists, unlinked people and merge suggestions: `/comms/customers`, `/comms/customers/:contactId`.
///
/// Strings for this section live in `ClientsContacts.xcstrings` beside this file: `LC(.contacts, key)` with the key written as a string literal.
struct ClientsContactsScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

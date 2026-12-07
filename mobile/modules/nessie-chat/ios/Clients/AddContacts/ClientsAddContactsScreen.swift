import SwiftUI

/// The Contacts "+" sheets: add contacts (`/compose/clients-contacts`) and a new list (`/compose/clients-list`).
///
/// Strings for this section live in `ClientsAddContacts.xcstrings` beside this file: `LC(.addContacts, key)` with the key written as a string literal.
struct ClientsAddContactsScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

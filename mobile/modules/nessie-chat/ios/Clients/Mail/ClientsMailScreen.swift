import SwiftUI

/// Connected mailboxes: `/mail`, `/mail/:source/:accountId`, `.../threads/:threadId`, `.../compose`.
///
/// Strings for this section live in `ClientsMail.xcstrings` beside this file: `LC(.mail, key)` with the key written as a string literal.
struct ClientsMailScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

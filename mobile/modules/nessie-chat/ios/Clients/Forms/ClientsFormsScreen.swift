import SwiftUI

/// Signup forms and contact forms: `/comms/newsletter/forms/:formId`, `/comms/contact-forms`, `/comms/contact-forms/:formId`.
///
/// Strings for this section live in `ClientsForms.xcstrings` beside this file: `LC(.forms, key)` with the key written as a string literal.
struct ClientsFormsScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

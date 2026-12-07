import SwiftUI

/// A campaign's email builder: `/comms/newsletter/campaigns/:campaignId/content`.
///
/// Strings for this section live in `ClientsNewsletterContent.xcstrings` beside this file: `LC(.newsletterContent, key)` with the key written as a string literal.
struct ClientsNewsletterContentScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

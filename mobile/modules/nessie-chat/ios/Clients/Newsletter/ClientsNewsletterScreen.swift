import SwiftUI

/// Newsletter campaigns, performance and settings: `/comms/newsletter`, `/comms/newsletter/campaigns/:campaignId`.
///
/// Strings for this section live in `ClientsNewsletter.xcstrings` beside this file: `LC(.newsletter, key)` with the key written as a string literal.
struct ClientsNewsletterScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

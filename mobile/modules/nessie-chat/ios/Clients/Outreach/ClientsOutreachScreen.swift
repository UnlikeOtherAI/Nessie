import SwiftUI

/// Outreach batches and message templates: `/comms/outreach`, `/comms/outreach/batches/:batchId`, `/comms/outreach/templates/:templateId`.
///
/// Strings for this section live in `ClientsOutreach.xcstrings` beside this file: `LC(.outreach, key)` with the key written as a string literal.
struct ClientsOutreachScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

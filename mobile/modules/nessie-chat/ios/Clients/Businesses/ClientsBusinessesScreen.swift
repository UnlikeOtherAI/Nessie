import SwiftUI

/// Businesses and their locations: `/comms/businesses`, `/comms/businesses/:provider/:teamId/:recordId`, `/comms/locations`.
///
/// Strings for this section live in `ClientsBusinesses.xcstrings` beside this file: `LC(.businesses, key)` with the key written as a string literal.
struct ClientsBusinessesScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

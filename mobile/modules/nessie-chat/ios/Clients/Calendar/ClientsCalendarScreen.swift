import SwiftUI

/// The team calendar: `/calendar`.
///
/// Strings for this section live in `ClientsCalendar.xcstrings` beside this file: `LC(.calendar, key)` with the key written as a string literal.
struct ClientsCalendarScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

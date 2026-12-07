import SwiftUI

/// The Clients dashboard and tasks: `/comms/dashboard`, `/comms/tasks`, `/comms/tasks/:taskId`.
///
/// Strings for this section live in `ClientsDashboard.xcstrings` beside this file: `LC(.dashboard, key)` with the key written as a string literal.
struct ClientsDashboardScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

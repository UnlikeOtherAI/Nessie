import SwiftUI

/// The customer record model and settings: `/comms/profile-model/...`, `/comms/fields/:kind`, `/comms/crm-settings`, `/comms/sales-lifecycle`.
///
/// Strings for this section live in `ClientsCrmSettings.xcstrings` beside this file: `LC(.crmSettings, key)` with the key written as a string literal.
struct ClientsCrmSettingsScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

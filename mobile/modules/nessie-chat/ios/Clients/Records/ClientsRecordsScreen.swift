import SwiftUI

/// CRM records and objects: `/comms/customers/:provider/:teamId/:recordId`, `/comms/objects/...`, `/comms/records/...`.
///
/// Strings for this section live in `ClientsRecords.xcstrings` beside this file: `LC(.records, key)` with the key written as a string literal.
struct ClientsRecordsScreen: View {
  /// Advertised to the page only once every address in this section is drawn natively.
  static let isNative = false
  let route: ClientsRoute

  var body: some View {
    ClientsUnavailableView()
      .clientsBar(route.defaultTitle)
  }
}

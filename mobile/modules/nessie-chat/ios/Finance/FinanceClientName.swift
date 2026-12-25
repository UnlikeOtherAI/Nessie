import SwiftUI

/// A client is shown by name, never by record ID. The CRM is asked each time: Finance keeps no copy.
/// `version` is the record a person reviewed; a client that changed since then is not named for it.
struct FinanceClientName<Content: View>: View {
  let session: FinanceSession
  let reference: [String: String]
  var known = ""
  var version = ""
  @ViewBuilder let content: (String) -> Content
  @State private var resolved = ""

  var body: some View {
    let name = known.isEmpty ? resolved : known
    content(name.isEmpty ? financeCopy("live.unnamedClient") : name)
      .task(id: [reference["nativeRecordId"] ?? "", version, known]) { await resolve() }
  }

  @MainActor private func resolve() async {
    resolved = ""
    guard known.isEmpty, session.active else { return }
    let path = financePath("/api/v1/finance/clients/resolve", reference)
    guard let client = try? await session.api.get(path)["client"], !Task.isCancelled, session.active,
      client["reference"] == .reference(reference),
      version.isEmpty || client["recordVersion"].text == version else { return }
    resolved = client["displayName"].text
  }
}

import NessieUI
import SwiftUI

private struct FinanceBusinessNameKey: EnvironmentKey {
  static let defaultValue: String? = nil
}

extension EnvironmentValues {
  /// The business whose books are on the page, named only when the team has more than one.
  var financeBusinessName: String? {
    get { self[FinanceBusinessNameKey.self] }
    set { self[FinanceBusinessNameKey.self] = newValue }
  }
}

/// Looks the team's businesses up beside a page of books, never before it, so the page can say whose books
/// it shows. A remembered business the person can no longer see gives way to the team's default.
struct FinanceBookScope: ViewModifier {
  let session: FinanceSession
  @State private var name: String?
  @State private var attempt = 0

  func body(content: Content) -> some View {
    content
      .id(attempt)
      .environment(\.financeBusinessName, name)
      .task(id: attempt) { await identify() }
  }

  @MainActor private func identify() async {
    let requested = session.route.params["entityId"]
    guard session.route.books, let page = try? await session.scoped("entities"),
      let entities = try? FinanceEntities(page, requested: requested, session: session) else { return }
    if requested != nil {
      // Links inside a page do not repeat the business, so the next page keeps the one opened here.
      if let id = entities.id { FinanceBusiness.choose(id, session) }
    } else if FinanceBusiness.gone(entities, session) {
      attempt += 1
      return
    }
    name = entities.rows.count > 1 ? entities.rows.first(where: { $0.id == entities.id })?["name"].text : nil
  }
}

/// Says whose books the page shows. The choice itself is on the Finance home.
struct FinanceBusinessRow: View {
  @Environment(\.financeBusinessName) private var name

  var body: some View {
    if let name {
      NessieSection { NessieValueRow(financeCopy("entities.business"), value: name) }
    }
  }
}

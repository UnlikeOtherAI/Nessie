import NessieUI
import SwiftUI

private struct FinanceBusinessNameKey: EnvironmentKey {
  static let defaultValue: String? = nil
}

private struct FinanceBusinessNamesKey: EnvironmentKey {
  static let defaultValue = [String: String]()
}

extension EnvironmentValues {
  /// The business whose books are on the page, named only when the team has more than one.
  var financeBusinessName: String? {
    get { self[FinanceBusinessNameKey.self] }
    set { self[FinanceBusinessNameKey.self] = newValue }
  }

  /// The team's businesses by id, empty unless it has more than one.
  var financeBusinessNames: [String: String] {
    get { self[FinanceBusinessNamesKey.self] }
    set { self[FinanceBusinessNamesKey.self] = newValue }
  }
}

/// Looks the team's businesses up beside a page of books, never before it, so the page can say whose books
/// it shows. A remembered business the person can no longer see gives way to the team's default.
struct FinanceBookScope: ViewModifier {
  let session: FinanceSession
  @State private var name: String?
  @State private var names = [String: String]()
  @State private var attempt = 0

  func body(content: Content) -> some View {
    content
      .id(attempt)
      .environment(\.financeBusinessName, name)
      .environment(\.financeBusinessNames, names)
      .task(id: attempt) { await identify() }
  }

  @MainActor private func identify() async {
    let requested = session.route.params["entityId"]
    // What the page reads with, before the list says which business is the default now.
    let used = session.business
    guard session.route.books, let page = try? await session.scoped("entities"),
      let entities = try? FinanceEntities(page, requested: requested, session: session) else { return }
    if requested != nil {
      // Links inside a page do not repeat the business, so the next page keeps the one opened here.
      if let id = entities.id { FinanceBusiness.choose(id, session) }
    } else {
      FinanceBusiness.gone(entities, session)
      // The page read a business that is gone, or one that is no longer the default: read it again.
      if let used, used != session.business {
        attempt += 1
        return
      }
    }
    names = entities.rows.count > 1
      ? Dictionary(uniqueKeysWithValues: entities.rows.map { ($0.id, $0["name"].text) }) : [:]
    name = entities.id.flatMap { names[$0] }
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

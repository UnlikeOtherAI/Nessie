import NessieUI
import SwiftUI

/// What the Filter sheet holds while it is open: the conditions as the person edits them, the one
/// whose editors are open, and the other tables a lookup can read. Apply turns the draft back into
/// the filter the list runs.
@MainActor
final class TableFilterDraftModel: ObservableObject {
  /// The conditions; empty when there is no filter.
  @Published var draft: TableFilterDraft = .empty
  /// The filter on show is more detailed than the sheet can draw. It stays as it is until cleared.
  @Published var undrawable = false
  /// The condition whose editors are open.
  @Published var editing: String?
  /// The team's other tables, which a lookup can read.
  @Published var tables: [TableListItem] = []
  /// The columns of a table a lookup reads, by the table's key.
  @Published var lookupColumns: [String: [TableColumn]] = [:]
  /// The sentence for a read of the other tables, or of one of them, that failed.
  @Published var lookupProblem: String?

  /// Every field a query can name: the columns and the five every row has.
  private(set) var fields: [String: TableQueryField] = [:]
  /// The columns a person picks a condition's column from.
  private(set) var pickable: [TableQueryField] = []
  private let tableID: String
  private let client: TablesClient

  init(tableID: String, client: TablesClient) {
    self.tableID = tableID
    self.client = client
  }

  /// Starts from the filter on show, with the table's fields.
  func prepare(filter: TablePredicate?, fields: [String: TableQueryField], pickable: [TableQueryField]) {
    let held = tableFilterDraft(of: filter, fields)
    draft = held ?? .empty
    undrawable = held == nil && filter != nil
    self.fields = fields
    self.pickable = pickable
    editing = nil
  }

  var tableNames: [String: String] {
    Dictionary(tables.map { ($0.key, $0.name) }, uniquingKeysWith: { first, _ in first })
  }

  /// The filter the draft is, for the list to run; nil when no condition is finished.
  var predicate: TablePredicate? {
    tableFilterPredicate(draft, fields: fields, locale: chatLocale())
  }

  /// The condition with this id, in the list or in a group.
  func condition(_ id: String) -> TableCondition? {
    for item in draft.items {
      switch item {
      case .condition(let condition):
        if condition.id == id { return condition }
      case .group(let group):
        if let found = group.conditions.first(where: { $0.id == id }) { return found }
      }
    }
    return nil
  }

  func update(_ id: String, _ change: (inout TableCondition) -> Void) {
    var held = draft
    held.items = held.items.map { item in
      switch item {
      case .condition(let condition):
        if condition.id == id {
          var made = condition
          change(&made)
          return .condition(made)
        }
        return item
      case .group(var group):
        group.conditions = group.conditions.map { condition in
          if condition.id == id {
            var made = condition
            change(&made)
            return made
          }
          return condition
        }
        return .group(group)
      }
    }
    draft = held
  }

  /// Whether all the conditions have to match or any of them: of the list, or of one group.
  func setMatch(_ match: TableMatch, of group: String?) {
    var held = draft
    if let group {
      held.items = held.items.map { item in
        guard case .group(var inside) = item, inside.id == group else { return item }
        inside.match = match
        return .group(inside)
      }
    } else {
      held.match = match
    }
    draft = held
  }

  /// A condition's text, typed into its editor.
  func text(_ id: String, _ part: WritableKeyPath<TableCondition, String>) -> Binding<String> {
    Binding(
      get: { [weak self] in self?.condition(id)?[keyPath: part] ?? "" },
      set: { [weak self] value in self?.update(id) { $0[keyPath: part] = value } })
  }

  /// Whether a text condition matches capitals.
  func capitals(_ id: String) -> Binding<Bool> {
    Binding(
      get: { [weak self] in self?.condition(id)?.matchCapitals ?? false },
      set: { [weak self] value in self?.update(id) { $0.matchCapitals = value } })
  }

  /// A new condition on the first column no condition names yet; its editors open.
  func addCondition(to group: String?) {
    guard let field = freshField() else { return }
    let condition = TableCondition(field: field)
    var held = draft
    if let group {
      held.items = held.items.map { item in
        guard case .group(var inside) = item, inside.id == group else { return item }
        inside.conditions.append(condition)
        return .group(inside)
      }
    } else {
      held.items.append(.condition(condition))
    }
    draft = held
    editing = condition.id
  }

  func addGroup() {
    guard let field = freshField() else { return }
    let condition = TableCondition(field: field)
    var held = draft
    held.items.append(.group(TableConditionGroup(match: .any, conditions: [condition])))
    draft = held
    editing = condition.id
  }

  /// Takes a condition out, wherever it is; a group left empty goes with it.
  func remove(_ id: String) {
    var held = draft
    held.items = held.items.compactMap { item in
      switch item {
      case .condition(let condition):
        return condition.id == id ? nil : item
      case .group(var group):
        if group.id == id { return nil }
        group.conditions.removeAll { $0.id == id }
        return group.conditions.isEmpty ? nil : .group(group)
      }
    }
    draft = held
    if editing == id { editing = nil }
  }

  /// The first column no condition names yet; the first column when every one is named.
  private func freshField() -> TableQueryField? {
    let named = Set(draft.items.flatMap { item -> [String] in
      switch item {
      case .condition(let condition): return [condition.field]
      case .group(let group): return group.conditions.map(\.field)
      }
    })
    return pickable.first { !named.contains($0.key) } ?? pickable.first ?? fields["id"]
  }

  /// The team's other tables, which a lookup can read. A failure is said beside the lookup.
  func loadTables() async {
    do {
      let list = try await client.list(projectID: nil)
      guard !Task.isCancelled, client.api.isActive else { return }
      tables = list.tables.filter { $0.id != tableID }
      lookupProblem = nil
    } catch {
      guard !Task.isCancelled, client.api.isActive else { return }
      tables = []
      lookupProblem = tablesRefusalMessage(tablesRefusalRead(of: error))
    }
  }

  /// The columns of one other table.
  func loadColumns(_ table: String) async {
    guard lookupColumns[table] == nil, let id = tables.first(where: { $0.key == table })?.id else { return }
    do {
      let detail = try await client.detail(id)
      guard !Task.isCancelled, client.api.isActive else { return }
      lookupColumns[table] = detail.columns
    } catch {
      guard !Task.isCancelled, client.api.isActive else { return }
      lookupProblem = tablesRefusalMessage(tablesRefusalRead(of: error))
    }
  }
}

import NessieUI
import SwiftUI

// The inside of the bar's sheets over a table: Sort, Columns and Summarise, and
// Save as a view. Each edits its draft; the sheet's Apply puts the draft back.

/// Something rows or groups can be sorted by: a column, or a summary's group or measure.
struct TableSortOption: Identifiable {
  let key: String
  let name: String
  let type: TableColumnType?
  var id: String { key }
}

/// What Sort offers: the columns while rows show; while a summary shows, its groups and measures.
func tablesSortOptions(
  summary: TableSummaryParts?, pickable: [TableQueryField], fields: [String: TableQueryField]
) -> [TableSortOption] {
  if let summary {
    let groups = tablesNamedGroups(summary, fields).map { named in
      TableSortOption(key: named.group.id, name: named.name, type: fields[named.field]?.type)
    }
    let metrics = summary.metrics.map {
      TableSortOption(key: $0.id, name: tablesMetricName($0, fields), type: .decimal)
    }
    return groups + metrics
  }
  return pickable.map { TableSortOption(key: $0.key, name: $0.name, type: $0.type) }
}

/// Up to three sorts, each a column and its direction in words for its type (`SortEditor`).
struct TableSortEditor: View {
  @ObservedObject var draft: TableSortDraft
  let options: [TableSortOption]

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if draft.order.isEmpty {
        Text(tablesText("query.sort.none")).nessieText(.body, .inkMuted)
      }
      ForEach(Array(draft.order.enumerated()), id: \.offset) { index, _ in
        sortRow(index)
      }
      if draft.order.count < TableQueryLimit.sorts {
        NessieButton(tablesText("query.sort.add"), icon: .plus, variant: .tinted) { draft.add(options) }
      }
    }
    .nessiePageMargin()
  }

  private func sortRow(_ index: Int) -> some View {
    let current = draft.order[index]
    let option = options.first { $0.key == current.field }
    let column = Binding<String?>(
      get: { current.field },
      set: { field in
        guard let field else { return }
        draft.order[index] = TableOrder(field: field, direction: current.direction)
      })
    let direction = Binding<String?>(
      get: { current.direction },
      set: { way in
        guard let way else { return }
        draft.order[index] = TableOrder(field: current.field, direction: way)
      })
    let words = tablesSortWords(option?.type)
    return VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieFormField(tablesText("query.sort.column")) {
        NessieSelect(
          tablesText("query.sort.column"), selection: column,
          options: options.map { NessieOption($0.key, $0.name) })
      }
      NessieFormField(tablesText("query.sort.direction")) {
        NessieSelect(
          tablesText("query.sort.direction"), selection: direction,
          options: [
            NessieOption("asc", tablesWord("query.sort.dir.", words + "_asc")),
            NessieOption("desc", tablesWord("query.sort.dir.", words + "_desc"))
          ])
      }
      NessieLink(tablesText("query.sort.remove"), icon: .trash, destructive: true) {
        draft.order.remove(at: index)
      }
    }
  }
}

/// A checklist to show and hide columns, with Show all; the last column shown stays (`ColumnsEditor`).
struct TableColumnsEditor: View {
  @ObservedObject var draft: TableColumnsDraft
  let columns: [TableColumn]

  private var shown: Int { columns.filter { !draft.hidden.contains($0.key) }.count }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieLink(tablesText("query.columns.showAll")) { draft.hidden = [] }
        .disabled(draft.hidden.isEmpty)
      NessieSection(tablesText("query.columns.label")) {
        ForEach(columns) { column in
          NessieChoiceRow(column.name, kind: .multiple, isSelected: !draft.hidden.contains(column.key)) {
            draft.toggle(column.key, shown: shown)
          }
        }
      }
    }
    .nessiePageMargin()
  }
}

/// Summarise: group by one to three columns and show a measure for each group (`SummariseEditor`).
struct TableSummariseEditor: View {
  @ObservedObject var draft: TableSummariseDraft
  let choices: [TableQueryField]
  /// Shows the rows again where the summary on show could not be drawn.
  let showRows: () -> Void

  /// The columns a measure can be taken of.
  private func columns(for operation: TableMeasureOp) -> [TableQueryField] {
    choices.filter { TableMeasureOp.offered(for: $0.type).contains(operation) }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if draft.drawable {
        groupEditors
        measureEditors
      } else {
        Text(tablesText("query.summarise.undrawable")).nessieText(.body, .inkMuted)
        NessieButton(tablesText("query.summarise.showRows"), variant: .secondary, action: showRows)
      }
    }
    .nessiePageMargin()
  }

  private var groupEditors: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      Text(tablesText("query.summarise.groupBy")).nessieText(.labelStrong, .ink)
      if draft.groups.isEmpty {
        Text(tablesText("query.summarise.noGroups")).nessieText(.body, .inkSubtle)
      }
      ForEach(draft.groups) { group in
        groupRow(group)
      }
      if draft.groups.count < TableQueryLimit.groups {
        NessieButton(tablesText("query.summarise.addGroup"), icon: .plus, variant: .tinted) {
          addGroup()
        }
      }
    }
  }

  private func groupRow(_ group: TableGroupPick) -> some View {
    let time = choices.first { $0.key == group.field }?.type.isTime ?? false
    return VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieFormField(tablesText("query.summarise.groupColumn")) {
        NessieSelect(
          tablesText("query.summarise.groupColumn"),
          selection: Binding<String?>(
            get: { group.field },
            set: { field in
              guard let field else { return }
              replace(group, with: TableGroupPick(field: field, grain: time ? "month" : nil))
            }),
          options: choices.map { NessieOption($0.key, $0.name) })
      }
      if time {
        NessieFormField(tablesText("query.summarise.grainLabel")) {
          NessieSelect(
            tablesText("query.summarise.grainLabel"),
            selection: Binding<String?>(
              get: { group.grain ?? "month" },
              set: { grain in
                replace(group, with: TableGroupPick(field: group.field, grain: grain))
              }),
            options: ["day", "week", "month", "year"].map {
              NessieOption($0, tablesWord("query.summarise.grain.", $0))
            })
        }
      }
      NessieLink(tablesText("query.summarise.removeGroup"), icon: .trash, destructive: true) {
        draft.groups.removeAll { $0.id == group.id }
      }
    }
  }

  private func replace(_ group: TableGroupPick, with next: TableGroupPick) {
    guard let index = draft.groups.firstIndex(where: { $0.id == group.id }) else { return }
    draft.groups[index] = next
  }

  /// A date groups by month until another grain is picked.
  private func addGroup() {
    let fresh = choices.first { field in !draft.groups.contains { $0.field == field.key } }
    guard let field = fresh else { return }
    draft.groups.append(TableGroupPick(field: field.key, grain: field.type.isTime ? "month" : nil))
  }

  private var measureEditors: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      Text(tablesText("query.summarise.showFor")).nessieText(.labelStrong, .ink)
      ForEach(Array(draft.measures.enumerated()), id: \.offset) { index, _ in
        measureRow(index)
      }
      NessieButton(tablesText("query.summarise.addMeasure"), icon: .plus, variant: .tinted) {
        draft.measures.append(TableMeasure(operation: .count, field: nil))
      }
    }
  }

  private func measureRow(_ index: Int) -> some View {
    let measure = draft.measures[index]
    let kinds: [TableMeasureOp] = [.count, .filled, .sum, .avg, .min, .max, .countDistinct]
    let offered = kinds.filter { $0 == .count || !columns(for: $0).isEmpty }
    return VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieFormField(tablesText("query.summarise.measureLabel")) {
        NessieSelect(
          tablesText("query.summarise.measureLabel"),
          selection: Binding<TableMeasureOp?>(
            get: { measure.operation },
            set: { operation in
              guard let operation else { return }
              draft.measures[index] = measureWith(operation, like: measure)
            }),
          options: offered.map { NessieOption($0, tablesWord("query.summarise.option.", $0.rawValue)) })
      }
      if measure.operation != .count {
        NessieFormField(tablesText("query.summarise.measureColumn")) {
          NessieSelect(
            tablesText("query.summarise.measureColumn"),
            selection: Binding<String?>(
              get: { measure.field },
              set: { field in
                draft.measures[index] = TableMeasure(operation: measure.operation, field: field)
              }),
            options: columns(for: measure.operation).map { NessieOption($0.key, $0.name) })
        }
      }
      NessieLink(tablesText("query.summarise.removeMeasure"), icon: .trash, destructive: true) {
        draft.measures.remove(at: index)
      }
    }
  }

  /// A measure of another kind keeps its column when that column offers the kind.
  private func measureWith(_ operation: TableMeasureOp, like measure: TableMeasure) -> TableMeasure {
    if operation == .count { return TableMeasure(operation: .count, field: nil) }
    let offered = columns(for: operation)
    let kept = offered.contains { $0.key == measure.field } ? measure.field : offered.first?.key
    return TableMeasure(operation: operation, field: kept)
  }
}

/// The name a view is saved under, with the reason the server refused it under the field.
struct TableSaveViewEditor: View {
  @ObservedObject var draft: TableSaveViewDraft

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(tablesText("query.saveView.body")).nessieText(.body, .inkMuted)
      NessieFormField(tablesText("query.saveView.name"), isRequired: true, error: draft.problem) {
        NessieTextField(tablesText("query.saveView.name"), text: $draft.name, hasError: draft.problem != nil)
      }
    }
    .nessiePageMargin()
  }
}

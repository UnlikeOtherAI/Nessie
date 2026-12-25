import NessieUI
import SwiftUI

/// The rows a table's page shows under its bar: records page by page, or a summary's groups.
struct TablePageRows: View {
  @ObservedObject var model: TablePageModel
  let client: TablesClient
  let tableID: String
  let projectID: String?
  let canAdd: Bool
  /// The rows someone else just changed.
  var lit: Set<String> = []
  /// The rows picked; nil while nothing is being picked.
  @Binding var selection: TableRowSelection?
  let addRow: () -> Void
  let importRows: () -> Void
  let clearFilter: () -> Void
  let navigate: (String) -> Void

  private var hasContent: Bool { !model.rows.isEmpty || !model.groups.isEmpty }

  @Environment(\.nessiePalette) private var palette

  @ViewBuilder var body: some View {
    if let failure = model.rowsFailure {
      NessieErrorState(
        failure, title: tablesText("states.couldNotLoad.title"), layout: hasContent ? .inline : .page,
        retry: {
          client.api.noteMutation()
          Task { await model.run(client, tableID: tableID) }
        })
    }
    if model.rowsFailure != nil && !hasContent {
      EmptyView()
    } else if model.rowsLoading && !hasContent {
      NessieSpinner()
    } else if let summary = model.parts.summary {
      summaryRows(summary)
    } else if model.rows.isEmpty {
      emptyRows
    } else {
      if selection != nil { selectAll }
      ForEach(model.rows) { row in
        if selection == nil { rowCard(row) } else { choice(row) }
      }
      NessieLoadMore(model.paging) { Task { await model.more(client, tableID: tableID) } }
      Text(model.countLine).nessieText(.footnote, .inkSubtle).nessiePageMargin()
    }
  }

  private var selectAll: some View {
    NessieChoiceRow(tablesText("selection.all"), kind: .multiple, isSelected: selection?.isAll == true) {
      selection = selection?.isAll == true ? .ids([]) : .all
    }
  }

  /// A record while picking: the same words, ticked or not.
  private func choice(_ row: TableRow) -> some View {
    let columns = model.shownColumns
    let first = columns.first.map { tableCell($0.style, row.values[$0.key] ?? .null) } ?? ""
    let rest = columns.dropFirst().prefix(3)
      .map { tableCell($0.style, row.values[$0.key] ?? .null) }
      .filter { !$0.isEmpty }
    return NessieChoiceRow(
      first.isEmpty ? tablesText("phone.untitled") : first, detail: rest.joined(separator: " · "), kind: .multiple,
      isSelected: selection?.contains(row.id) == true
    ) { selection?.toggle(row.id, loaded: model.rows.map(\.id)) }
  }

  /// A record on a phone: the first column leads, the next three follow; the row opens every field.
  private func rowCard(_ row: TableRow) -> some View {
    let columns = model.shownColumns
    let first = columns.first.map { tableCell($0.style, row.values[$0.key] ?? .null) } ?? ""
    let cells = columns.dropFirst().prefix(3).compactMap { column -> NessieDataCell? in
      let text = tableCell(column.style, row.values[column.key] ?? .null)
      return text.isEmpty ? nil : NessieDataCell(column.name, text)
    }
    return NessieDataRow(first.isEmpty ? tablesText("phone.untitled") : first, cells: cells) {
      navigate(TablesAddress.row(tableID, row.id, projectID: projectID))
    }
    .background(lit.contains(row.id) ? palette.accentSoft : .clear, in: RoundedRectangle(cornerRadius: NessieRadius.lg))
    .animation(.easeOut, value: lit)
  }

  /// The rows a filter or a search match: none. Or no rows at all, and the way to add the first.
  @ViewBuilder private var emptyRows: some View {
    if model.parts.isNarrowed {
      NessieEmptyState(tablesText("states.noMatch.title"), icon: .database) {
        NessieButton(tablesText("states.clearFilter"), variant: .secondary, action: clearFilter)
      }
    } else {
      NessieEmptyState(
        tablesText("states.noRows.title"), message: tablesText("states.noRows.body"), icon: .database
      ) {
        if canAdd {
          NessieButton(tablesText("states.addRow"), variant: .primary, action: addRow)
          NessieButton(tablesText("states.importRows"), icon: .upload, action: importRows)
        }
      }
    }
  }

  /// A summary: "Showing a summary. Show the rows", then one record per group.
  private func summaryRows(_ summary: TableSummaryParts) -> some View {
    let named = tablesNamedGroups(summary, model.fields)
    return VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieNotice(tablesText("summary.line.before"), tone: .accent) {
        NessieLink(tablesText("summary.line.action")) { model.showRows() }
      }
      .nessiePageMargin()
      if model.total == TableQueryLimit.take {
        Text(tablesCount("summary.truncated", TableQueryLimit.take, ["formatted": tableCount(TableQueryLimit.take)]))
          .nessieText(.footnote, .inkSubtle).nessiePageMargin()
      }
      ForEach(Array(model.groups.enumerated()), id: \.offset) { _, group in
        let title = named.first.flatMap { group[$0.group.id] }.map { groupText($0, key: named.first?.field) } ?? ""
        NessieDataRow(title.isEmpty ? "—" : title, cells: groupCells(group, named: named, summary: summary)) {
          openGroup(group, summary: summary)
        }
      }
    }
  }

  /// The rows of one group, under the filter that already holds.
  private func openGroup(_ group: [String: TableCellValue], summary: TableSummaryParts) {
    let instants = Set(model.fields.values.filter { $0.type == .instant }.map(\.key))
    guard let filter = tableGroupFilter(
      model.parts.filter, dimensions: summary.dimensions, group: group, instantFields: instants)
    else { return }
    model.showRows()
    model.parts.filter = filter
  }

  /// A group's other dimensions, then its figures.
  private func groupCells(
    _ group: [String: TableCellValue], named: [TablesNamedGroup], summary: TableSummaryParts
  ) -> [NessieDataCell] {
    let dimensions: [NessieDataCell] = named.dropFirst().compactMap { item in
      group[item.group.id].map { NessieDataCell(item.name, groupText($0, key: item.field)) }
    }
    let figures: [NessieDataCell] = summary.metrics.compactMap { metric in
      group[metric.id].map { NessieDataCell(tablesMetricName(metric, model.fields), tableCellText($0)) }
    }
    return dimensions + figures
  }

  /// A group's value as the column reads it, or as written when the column is gone.
  private func groupText(_ value: TableCellValue, key: String?) -> String {
    guard let key, let field = model.fields[key] else { return tableCellText(value) }
    return tableCell(field.style, value)
  }
}

extension TablePageModel {
  /// "312 of 4,340 rows", "4,340 rows", or "14 groups" while a summary shows.
  var countLine: String {
    let all = detail?.table.rowCount ?? 0
    if parts.summary != nil, let groups = total {
      return tablesCount("bar.groups", groups, ["formatted": tableCount(groups)])
    }
    if parts.isNarrowed, let shown = total {
      return tablesCount("bar.rowsOf", all, ["formatted": tableCount(all), "shown": tableCount(shown)])
    }
    return tablesCount("bar.rows", all, ["formatted": tableCount(all)])
  }
}

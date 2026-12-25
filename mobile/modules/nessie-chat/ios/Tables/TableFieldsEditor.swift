import NessieUI
import SwiftUI

/// The fields sheet's content: every column, or one column's editor.
struct TableFieldsEditor: View {
  @ObservedObject var fields: TableFieldsModel
  let detail: TableDetail
  let client: TablesClient
  /// The table's columns changed: read it again.
  let changed: () async -> Void
  /// Close the sheet and show the rows a refusal named.
  let showRows: ([String]) -> Void

  @State private var askingRemove = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if fields.mode == .list { columnList } else { columnEditor }
    }
  }

  // MARK: The list

  @ViewBuilder private var columnList: some View {
    NessieSection {
      ForEach(detail.liveColumns) { column in
        NessieListRow(
          column.name, subtitle: tablesWord("types.", column.type.rawValue + ".label"), accessory: .chevron
        ) { fields.show(.edit(column)) }
      }
    }
    NessieButton(tablesText("header.addColumn"), icon: .plus, variant: .secondary) { fields.show(.add) }
      .nessiePageMargin()
  }

  // MARK: One column

  private var problems: [TableColumnDraftProblem] { fields.tried ? fields.draft.problems : [] }

  private struct PreviewKey: Hashable {
    let column: String?
    let type: TableColumnType
  }

  private var columnEditor: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(tablesText("column.name"), isRequired: true) {
        NessieTextField(
          tablesText("column.name"), text: $fields.draft.name, hasError: problems.contains(.name))
      }
      typeFields
      if fields.draft.type == .choice { choiceFields }
      NessieFormField(tablesText("column.description")) {
        NessieTextField(tablesText("column.description"), text: $fields.draft.description)
      }
      switches
      if let column = fields.editing {
        Text(tablesText("column.agentsCall", ["key": column.key])).nessieText(.footnote, .inkSubtle)
      }
      convertNotice
      if case .other(let sentence)? = fields.held { NessieNotice(sentence, tone: .danger) }
      if let column = fields.editing { columnActions(column) }
    }
    .nessiePageMargin()
    .task(id: PreviewKey(column: fields.editing?.id, type: fields.draft.type)) {
      await fields.readPreview(client, tableID: detail.table.id, rowCount: detail.table.rowCount)
    }
  }

  @ViewBuilder private var typeFields: some View {
    NessieFormField(tablesText("column.type")) {
      NessieSelect(
        tablesText("column.type"),
        selection: Binding<TableColumnType?>(
          get: { fields.draft.type },
          set: { type in
            guard let type else { return }
            fields.draft.type = type
            fields.held = nil
          }),
        options: TableColumnType.allCases.map {
          NessieOption(
            $0, tablesWord("types.", $0.rawValue + ".label"), detail: tablesWord("types.", $0.rawValue + ".gloss"))
        })
    }
    if fields.draft.type == .decimal || fields.draft.type == .integer {
      NessieFormField(tablesText("column.unit")) {
        NessieTextField(tablesText("column.unitPlaceholder"), text: $fields.draft.unit)
      }
    }
    if fields.draft.type == .decimal {
      NessieFormField(
        tablesText("column.scale"), error: problems.contains(.scale) ? tablesText("column.problems.scale") : nil
      ) {
        NessieTextField(
          tablesText("column.scale"), text: $fields.draft.scale, hasError: problems.contains(.scale)
        ).keyboardType(.numberPad)
      }
    }
  }

  @ViewBuilder private var choiceFields: some View {
    NessieFormField(
      tablesText("column.choices"),
      error: problems.contains(.choices) ? tablesText("column.problems.choices") : nil
    ) {
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        ForEach(Array(fields.draft.choices.enumerated()), id: \.element.id) { index, choice in
          choiceRow(index, choice)
        }
        NessieLink(tablesText("column.addChoice"), icon: .plus) {
          fields.draft.choices.append(TableChoiceDraft(code: nil, label: ""))
        }
      }
    }
  }

  private func choiceRow(_ index: Int, _ choice: TableChoiceDraft) -> some View {
    let number = tablesText("column.choiceNumber", ["number": tableCount(index + 1)])
    let trimmed = choice.label.trimmingCharacters(in: .whitespaces)
    let named = trimmed.isEmpty ? number : trimmed
    return HStack(spacing: NessieSpace.s4) {
      NessieTextField(number, text: Binding(
        get: { fields.draft.choices.first { $0.id == choice.id }?.label ?? "" },
        set: { label in
          if let found = fields.draft.choices.firstIndex(where: { $0.id == choice.id }) {
            fields.draft.choices[found].label = label
          }
        }))
      NessieIconButton(.arrowUp, label: tablesText("column.moveUp", ["label": named])) {
        if index > 0 { fields.draft.choices.swapAt(index, index - 1) }
      }
      NessieIconButton(.arrowDown, label: tablesText("column.moveDown", ["label": named])) {
        if index < fields.draft.choices.count - 1 { fields.draft.choices.swapAt(index, index + 1) }
      }
      NessieIconButton(.x, label: tablesText("column.removeChoice", ["label": named])) {
        fields.draft.choices.removeAll { $0.id == choice.id }
      }
    }
  }

  @ViewBuilder private var switches: some View {
    NessieSwitchRow(tablesText("column.required"), isOn: $fields.draft.isRequired)
    NessieSwitchRow(tablesText("column.unique"), isOn: $fields.draft.isUnique)
    if case .onSwitch(let sentence, let rowIDs)? = fields.held {
      NessieNotice(sentence, tone: .danger) {
        if !rowIDs.isEmpty { NessieLink(tablesText("column.showRows")) { showRows(rowIDs) } }
      }
    }
  }

  @ViewBuilder private var convertNotice: some View {
    if let converting = fields.converting {
      let examples = converting.examples.prefix(5).map { "“" + tableCellText($0) + "”" }.joined(separator: " · ")
      NessieNotice(
        tablesWordCount(
          "column.unconvertible.", fields.draft.type.rawValue, converting.count,
          ["formatted": tableCount(converting.count)]),
        title: nil, tone: .warning
      ) {
        if !examples.isEmpty { Text(examples).nessieText(.footnote, .inkMuted) }
        if !converting.rowIDs.isEmpty {
          NessieLink(tablesText("column.showRows")) { showRows(converting.rowIDs) }
        }
      }
    } else if fields.changedKind != nil, let preview = fields.preview, preview.rowsChecked > 0 {
      Text(tablesCount(
        "query.typePreview.allConvert", preview.rowsChecked, ["formatted": tableCount(preview.rowsChecked)]))
        .nessieText(.footnote, .inkMuted)
    }
  }

  @ViewBuilder private func columnActions(_ column: TableColumn) -> some View {
    let index = detail.liveColumns.firstIndex { $0.id == column.id } ?? 0
    HStack(spacing: NessieSpace.s16) {
      if index > 0 {
        NessieLink(tablesText("column.moveUp", ["label": column.name]), icon: .arrowUp) { move(column, -1) }
      }
      if index < detail.liveColumns.count - 1 {
        NessieLink(tablesText("column.moveDown", ["label": column.name]), icon: .arrowDown) { move(column, 1) }
      }
    }
    NessieLink(tablesText("header.remove"), icon: .trash, destructive: true) { askingRemove = true }
      .nessieConfirm(
        tablesText("remove.title"), isPresented: $askingRemove,
        message: tablesText("remove.body", ["name": column.name]),
        confirmTitle: tablesText("remove.confirm"), cancelTitle: tablesText("remove.keep"),
        onConfirm: { Task { await remove(column) } })
  }

  private func move(_ column: TableColumn, _ step: Int) {
    Task {
      if await fields.move(client, detail: detail, column: column, by: step) { await changed() }
    }
  }

  @MainActor private func remove(_ column: TableColumn) async {
    guard await fields.remove(client, tableID: detail.table.id, column: column) else { return }
    await changed()
    fields.show(.list)
  }
}

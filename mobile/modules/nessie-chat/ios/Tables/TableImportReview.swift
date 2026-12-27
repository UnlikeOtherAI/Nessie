import NessieUI
import SwiftUI

/// "Check the columns": every column of the file, for a new table or into the one that exists.
struct TableImportReview: View {
  @ObservedObject var model: TableImportModel
  let client: TablesClient
  let proposal: TableImportProposal

  /// What "Find a column" holds.
  @State private var find = ""

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      heading
      columnTools
      if let into = model.into {
        unmatched(into)
        ForEach(model.drafts) { draft in
          if matches(draft.label) { targetField(draft, into: into) }
        }
      } else {
        ForEach($model.drafts) { $draft in
          if matches(draft.label, draft.name) { columnFields($draft) }
        }
        NessieFormField(tablesText("transfer.import.columns.tableName"), isRequired: true) {
          NessieTextField(tablesText("transfer.import.columns.tableName"), text: $model.name)
        }
        NessieFormField(tablesText("audience.label")) {
          TableAudiencePicker(audience: $model.audience, choices: model.choices)
        }
      }
      if model.tried && model.mapping.isEmpty {
        NessieNotice(tablesText("transfer.import.columns.noneIncluded"), tone: .danger)
      }
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var heading: some View {
    let rows = tablesCount(
      "transfer.import.rowCount", proposal.rowCount, ["formatted": tableCount(proposal.rowCount)])
    let columns = tablesCount(
      "transfer.import.columnCount", proposal.columns.count, ["formatted": tableCount(proposal.columns.count)])
    Text(tablesText("transfer.import.columns.title")).nessieText(.heading, .ink)
    Text(tablesText(
      "transfer.import.columns.read", ["rows": rows, "columns": columns, "file": proposal.source.name]))
      .nessieText(.label, .inkMuted)
    if let into = model.into {
      Text(tablesText("transfer.import.into.adding", ["name": into.table.name])).nessieText(.label, .inkMuted)
    }
    NessieSwitchRow(
      tablesText("transfer.import.columns.firstRowIsHeadings"),
      isOn: Binding(
        get: { proposal.firstRowIsHeadings },
        set: { first in Task { await model.setHeadings(client, first) } }))
      .disabled(model.busy)
  }

  /// Include all or none, Find a column, and how many columns will be imported.
  @ViewBuilder private var columnTools: some View {
    if model.into == nil {
      NessieButtonRow {
        NessieButton(tablesText("transfer.import.columns.includeAll"), size: .compact) { includeEvery(true) }
        NessieButton(tablesText("transfer.import.columns.includeNone"), size: .compact) { includeEvery(false) }
      }
    }
    NessieSearchField(text: $find, placeholder: tablesText("transfer.import.columns.find"))
    let total = model.drafts.count
    let shown = model.into == nil ? model.drafts.filter(\.include).count : model.mapping.count
    Text(Self.plain(tablesCount(
      "transfer.import.columns.count", total,
      ["formatted": tableCount(total), "shown": tableCount(shown)])))
      .nessieText(.label, .inkMuted)
  }

  /// The file columns the table has no column for, until each is chosen.
  @ViewBuilder private func unmatched(_ into: TableDetail) -> some View {
    let defaults = tableImportTargets(model.drafts, columns: into.liveColumns)
    let count = model.drafts.filter {
      defaults[$0.source] == .skip && model.targets[$0.source] == .skip
    }.count
    if count >= 1 {
      NessieNotice(Self.plain(tablesCount(
        "transfer.import.into.unmatched", count,
        ["formatted": tableCount(count), "name": into.table.name])), tone: .warning)
    }
  }

  private func includeEvery(_ include: Bool) {
    for index in model.drafts.indices { model.drafts[index].include = include }
  }

  private func matches(_ names: String...) -> Bool {
    let wanted = find.trimmingCharacters(in: .whitespacesAndNewlines)
    return wanted.isEmpty || names.contains { $0.localizedCaseInsensitiveContains(wanted) }
  }

  /// The web draws part of these sentences strong; here the sentence is one line of text.
  private static func plain(_ sentence: String) -> String {
    sentence.replacingOccurrences(of: "<strong>", with: "").replacingOccurrences(of: "</strong>", with: "")
  }

  private func samples(_ draft: TableImportDraft) -> String {
    draft.samples.isEmpty
      ? tablesText("transfer.import.columns.noSamples") : draft.samples.joined(separator: " · ")
  }

  private func targetField(_ draft: TableImportDraft, into: TableDetail) -> some View {
    let taken = Set(model.targets.filter { $0.key != draft.source }.values.compactMap { target -> String? in
      if case .into(let key) = target { return key }
      return nil
    })
    let open = into.liveColumns.filter { !taken.contains($0.key) }
    return NessieFormField(draft.label, help: samples(draft)) {
      NessieSelect(
        tablesText("transfer.import.into.target", ["heading": draft.label]),
        selection: Binding<TableImportTarget?>(
          get: { model.targets[draft.source] },
          set: { model.targets[draft.source] = $0 ?? .skip }),
        options: open.map { NessieOption(TableImportTarget.into($0.key), $0.name) } + [
          NessieOption(.skip, tablesText("transfer.import.into.skip")),
          NessieOption(.new, tablesText("transfer.import.into.new"))
        ])
    }
  }

  private func columnFields(_ draft: Binding<TableImportDraft>) -> some View {
    let held = draft.wrappedValue
    let problem = model.tried ? tableImportProblems(model.drafts)[held.source] : nil
    let problemText = problem.map {
      $0 == .nameMissing
        ? tablesText("transfer.import.columns.nameMissing")
        : tablesText("transfer.import.columns.nameRepeated")
    }
    return VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSwitchRow(
        tablesText("transfer.import.columns.include", ["name": held.name.isEmpty ? held.label : held.name]),
        isOn: draft.include)
      if held.include {
        NessieFormField(
          tablesText("transfer.import.columns.name", ["heading": held.label]), error: problemText
        ) {
          NessieTextField(held.label, text: draft.name, hasError: problemText != nil)
        }
        NessieFormField(
          tablesText("transfer.import.columns.type", ["name": held.name]), help: reason(held)
        ) {
          NessieSelect(
            tablesText("column.type"),
            selection: Binding<TableColumnType?>(
              get: { draft.wrappedValue.type },
              set: { draft.wrappedValue.type = $0 ?? held.suggested }),
            options: held.types.map { NessieOption($0, tablesWord("types.", $0.rawValue + ".label")) })
        }
      }
      Text(samples(held)).nessieText(.footnote, .inkSubtle)
      NessieDivider()
    }
  }

  /// Why the suggested type, when it is not plain text.
  private func reason(_ draft: TableImportDraft) -> String? {
    guard draft.type == draft.suggested, draft.reason != "text" else { return nil }
    return tablesWordCount("transfer.import.reason.", draft.reason, draft.choices.count, [
      "count": tableCount(draft.choices.count)
    ])
  }
}

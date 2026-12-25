import NessieUI
import SwiftUI

/// The inside of the Filter sheet: the conditions, all or any of which rows have to match, with
/// one level of groups (`FilterEditor`). A condition's editors open under its row. Apply runs what
/// is finished; a condition still being typed matches nothing until it is.
struct TableFilterEditor: View {
  @ObservedObject var holder: TableFilterDraftModel

  private var fields: [String: TableQueryField] { holder.fields }

  var body: some View {
    Group {
      if holder.undrawable {
        undrawable
      } else {
        editor(holder.draft)
      }
    }
    .nessiePageMargin()
    .task { await holder.loadTables() }
  }

  /// A filter the sheet cannot draw stays as it is; the person can clear it and start again.
  private var undrawable: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(tablesText("query.filter.undrawable")).nessieText(.body, .inkMuted)
      // Clearing starts an empty sheet: nothing runs until a condition is finished.
      NessieButton(tablesText("query.filter.clear"), variant: .secondary) {
        holder.undrawable = false
        holder.draft = .empty
      }
    }
  }

  private func editor(_ draft: TableFilterDraft) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(tablesText("query.filter.match", ["choice": draft.match.word])).nessieText(.footnote, .inkMuted)
      matchControl(draft.match, of: nil)
      if draft.items.isEmpty {
        Text(tablesText("query.filter.none")).nessieText(.body, .inkSubtle)
      }
      ForEach(draft.items) { item in
        switch item {
        case .condition(let condition): conditionRow(condition)
        case .group(let group): groupEditor(group)
        }
      }
      NessieButtonRow {
        NessieButton(tablesText("query.filter.addCondition"), icon: .plus, variant: .tinted) {
          holder.addCondition(to: nil)
        }
        NessieButton(tablesText("query.filter.addGroup"), icon: .plus, variant: .tinted) { holder.addGroup() }
      }
    }
  }

  private func matchControl(_ match: TableMatch, of group: String?) -> some View {
    NessieSegmentedControl(
      tablesText("query.filter.matchLabel"),
      selection: Binding<TableMatch>(get: { match }, set: { holder.setMatch($0, of: group) }),
      options: [
        NessieOption(TableMatch.all, tablesWord("query.filter.", TableMatch.all.word)),
        NessieOption(TableMatch.any, tablesWord("query.filter.", TableMatch.any.word))
      ])
  }

  /// One group: the conditions inside it, any or all of which have to match.
  private func groupEditor(_ group: TableConditionGroup) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      Text(tablesText("query.filter.groupMatch", ["choice": group.match.word])).nessieText(.footnote, .inkMuted)
      matchControl(group.match, of: group.id)
      ForEach(group.conditions) { condition in conditionRow(condition) }
      NessieButton(
        tablesText("query.filter.addCondition"), icon: .plus, variant: .tinted, size: .compact
      ) {
        holder.addCondition(to: group.id)
      }
      NessieLink(tablesText("query.filter.removeGroup"), icon: .trash, destructive: true) { holder.remove(group.id) }
    }
  }

  private func conditionRow(_ condition: TableCondition) -> some View {
    let field = fields[condition.field]
    let phrase = tablesConditionPhrase(condition, fields, tableNames: holder.tableNames)
    return VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieListRow(field?.name ?? condition.field, subtitle: phrase, accessory: .chevron, subtitleLines: 3) {
        holder.editing = holder.editing == condition.id ? nil : condition.id
      }
      if holder.editing == condition.id {
        editors(condition, field)
      }
    }
  }

  @ViewBuilder private func editors(_ condition: TableCondition, _ field: TableQueryField?) -> some View {
    if let field {
      NessieFormField(tablesText("query.filter.column")) { columnSelect(condition) }
      NessieFormField(tablesText("query.filter.operator")) { operatorSelect(condition, field) }
      valueEditor(condition, field)
    }
    NessieLink(tablesText("query.filter.remove"), icon: .trash, destructive: true) { holder.remove(condition.id) }
  }

  private func columnSelect(_ condition: TableCondition) -> some View {
    NessieSelect(
      tablesText("query.filter.column"),
      selection: Binding<String?>(
        get: { condition.field },
        set: { key in
          guard let key, let field = fields[key] else { return }
          holder.update(condition.id) { made in
            made = TableCondition(field: field)
            made.id = condition.id
          }
        }),
      options: holder.pickable.map { NessieOption($0.key, $0.name) })
  }

  private func operatorSelect(_ condition: TableCondition, _ field: TableQueryField) -> some View {
    NessieSelect(
      tablesText("query.filter.operator"),
      selection: Binding<TableConditionOp?>(
        get: { condition.operation },
        set: { operation in
          guard let operation else { return }
          holder.update(condition.id) { $0.operation = operation }
        }),
      options: tableConditionOps(for: field.type).map {
        NessieOption($0, tablesWord("query.filter.op.", $0.rawValue))
      })
  }

  // MARK: What a condition compares with

  @ViewBuilder private func valueEditor(_ condition: TableCondition, _ field: TableQueryField) -> some View {
    switch condition.operation {
    case .equals, .isNot, .moreThan, .atLeast, .lessThan, .atMost:
      valueField(tablesText("query.filter.value"), condition, field, \.value)
    case .between:
      valueField(tablesText("query.filter.from"), condition, field, \.value)
      valueField(tablesText("query.filter.to"), condition, field, \.upper)
    case .contains, .startsWith:
      NessieFormField(tablesText("query.filter.value")) {
        NessieTextField(tablesText("query.filter.value"), text: holder.text(condition.id, \.value))
      }
      NessieSwitchRow(tablesText("query.filter.matchCapitals"), isOn: holder.capitals(condition.id))
    case .isAnyOf:
      ForEach(field.style.choices) { choice in
        NessieChoiceRow(choice.label, kind: .multiple, isSelected: condition.values.contains(choice.code)) {
          holder.update(condition.id) { made in
            if made.values.contains(choice.code) {
              made.values.removeAll { $0 == choice.code }
            } else {
              made.values.append(choice.code)
            }
          }
        }
      }
    case .inLast:
      NessieFormField(tablesText("query.filter.amount")) {
        NessieTextField(tablesText("query.filter.amount"), text: holder.text(condition.id, \.amount))
          .keyboardType(.numberPad)
      }
    case .inTable, .notInTable:
      lookupEditor(condition, field)
    case .isBlank, .isFilledIn, .isYes, .isNo, .thisWeek, .thisMonth, .lastMonth:
      EmptyView()
    }
  }

  /// A value in the column's own editor: a picker for a date, a menu for a choice, a field for the rest.
  @ViewBuilder private func valueField(
    _ title: String, _ condition: TableCondition, _ field: TableQueryField,
    _ part: WritableKeyPath<TableCondition, String>
  ) -> some View {
    switch field.type {
    case .date:
      NessieFormField(title) {
        NessieDateField(
          title,
          selection: Binding<Date>(
            get: { tableCalendarDate(condition[keyPath: part]) ?? Date() },
            set: { day in
              holder.update(condition.id) { $0[keyPath: part] = TableFormats.shared.dayString(date: day) }
            }),
          mode: .date)
      }
    case .instant:
      NessieFormField(title) {
        NessieDateField(
          title,
          selection: Binding<Date>(
            get: { tableInstant(condition[keyPath: part]) ?? Date() },
            set: { moment in holder.update(condition.id) { $0[keyPath: part] = tableInstantString(moment) } }),
          mode: .dateTime)
      }
    case .choice:
      NessieFormField(title) {
        NessieSelect(
          title,
          selection: Binding<String?>(
            get: { condition[keyPath: part].isEmpty ? nil : condition[keyPath: part] },
            set: { code in holder.update(condition.id) { $0[keyPath: part] = code ?? "" } }),
          options: field.style.choices.map { NessieOption($0.code, $0.label) })
      }
    case .integer, .decimal:
      NessieFormField(title) {
        NessieTextField(title, text: holder.text(condition.id, part)).keyboardType(.decimalPad)
      }
    case .email:
      NessieFormField(title) {
        NessieTextField(title, text: holder.text(condition.id, part)).keyboardType(.emailAddress)
      }
    case .phone:
      NessieFormField(title) {
        NessieTextField(title, text: holder.text(condition.id, part)).keyboardType(.phonePad)
      }
    default:
      NessieFormField(title) { NessieTextField(title, text: holder.text(condition.id, part)) }
    }
  }

  // MARK: Lookups

  /// "is in another table's column": which table, and which of its columns of the same kind.
  @ViewBuilder private func lookupEditor(_ condition: TableCondition, _ field: TableQueryField) -> some View {
    if let problem = holder.lookupProblem {
      NessieErrorState(problem, layout: .inline, retry: { Task { await holder.loadTables() } })
    } else if holder.tables.isEmpty {
      Text(tablesText("query.filter.noOtherTables")).nessieText(.body, .inkMuted)
    } else {
      NessieFormField(tablesText("query.filter.otherTable")) {
        NessieSelect(
          tablesText("query.filter.chooseTable"),
          selection: Binding<String?>(
            get: { condition.lookup?.table },
            set: { key in
              holder.update(condition.id) { made in
                made.lookup = key.map { TableLookup(table: $0, column: "") }
              }
            }),
          options: holder.tables.map { NessieOption($0.key, $0.name) })
      }
      if let lookup = condition.lookup, !lookup.table.isEmpty {
        lookupColumnsEditor(condition, field, lookup)
          .task(id: lookup.table) { await holder.loadColumns(lookup.table) }
      }
    }
  }

  private func lookupColumnsEditor(
    _ condition: TableCondition, _ field: TableQueryField, _ lookup: TableLookup
  ) -> some View {
    let sameKind = (holder.lookupColumns[lookup.table] ?? []).filter {
      !$0.isRemoved && $0.kind == field.style.kind
    }
    return NessieFormField(tablesText("query.filter.otherColumn")) {
      NessieSelect(
        tablesText("query.filter.chooseColumn"),
        selection: Binding<String?>(
          get: { lookup.column.isEmpty ? nil : lookup.column },
          set: { column in
            holder.update(condition.id) { made in
              made.lookup = column.map { TableLookup(table: lookup.table, column: $0) }
            }
          }),
        options: sameKind.map { NessieOption($0.key, $0.name) })
    }
  }
}

import NessieUI
import SwiftUI

/// What one column lets through: some of its values, or a condition. Nothing is filtered until it is applied.
/// The same page lives in docs/DocsSheetFilterForm.kt.
struct DocsSheetFilterForm: View {
  @ObservedObject var session: DocsSheetSession
  let close: () -> Void

  @State private var column = 1
  @State private var byCondition = false
  @State private var search = ""
  @State private var values: [String]?
  @State private var isTruncated = false
  @State private var chosen: Set<String> = []
  @State private var blanks = true
  @State private var condition = DocsSheetCondition.contains
  @State private var first = ""
  @State private var second = ""
  @State private var failed = false
  @State private var revision = 0

  private var range: NessieSheetRange { session.filterable }
  private var narrowed: [String] {
    let needle = search.trimmingCharacters(in: .whitespacesAndNewlines)
    let all = values ?? []
    return needle.isEmpty ? all : all.filter { $0.localizedCaseInsensitiveContains(needle) }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        NessieFormField(sheetsText("filter.column")) {
          NessieSelect(sheetsText("filter.column"), selection: $column, options: columns)
        }
        HStack(spacing: NessieSpace.s8) {
          NessieButton(sheetsText("sort.up"), icon: .arrowDownAZ, size: .compact) { sort(false) }
          NessieButton(sheetsText("sort.down"), icon: .sort, size: .compact) { sort(true) }
        }
        NessieSegmentedControl(sheetsText("filter.kind"), selection: $byCondition, options: [
          NessieOption(false, sheetsText("filter.byValues")), NessieOption(true, sheetsText("filter.byCondition"))
        ])
      }
      .nessiePageMargin()
      if byCondition { conditions } else { list }
      VStack(spacing: NessieSpace.s8) {
        NessieButton(sheetsText("filter.apply"), variant: .primary, fullWidth: true) { apply() }
          .disabled(!byCondition && values == nil)
        if session.filter?.columns[column] != nil {
          NessieButton(sheetsText("filter.clear"), fullWidth: true) {
            session.setFilter(column: column, by: nil)
            close()
          }
        }
      }
      .nessiePageMargin()
    }
    .disabled(session.isMoving)
    .onAppear {
      column = min(max(session.selection.left, range.left), range.right)
    }
    .task { await session.readHeadings(of: range) }
    .task(id: "\(column):\(revision)") { await load() }
  }

  private var columns: [NessieOption<Int>] {
    (range.left...min(range.right, range.left + 255)).map {
      NessieOption($0, session.heading(of: $0, in: range))
    }
  }

  @ViewBuilder private var list: some View {
    NessieSearchField(text: $search, placeholder: sheetsText("filter.search")).nessiePageMargin()
    if failed {
      NessieErrorState(sheetsText("loadFailed"), layout: .inline) { revision += 1 }
    } else if values == nil {
      NessieSpinner()
    } else {
      HStack(spacing: NessieSpace.s8) {
        NessieButton(sheetsText("filter.selectAll"), size: .compact) { chosen.formUnion(narrowed) }
        NessieButton(sheetsText("filter.selectNone"), size: .compact) { chosen.subtract(narrowed) }
      }
      .nessiePageMargin()
      if isTruncated { NessieNotice(sheetsText("filter.truncated"), tone: .info).nessiePageMargin() }
      NessieSection {
        ForEach(narrowed, id: \.self) { value in
          NessieChoiceRow(value, kind: .multiple, isSelected: chosen.contains(value)) {
            if chosen.remove(value) == nil { chosen.insert(value) }
          }
        }
        if search.isEmpty {
          NessieChoiceRow(sheetsText("filter.blanks"), kind: .multiple, isSelected: blanks) { blanks.toggle() }
        }
      }
      if narrowed.isEmpty, !search.isEmpty {
        Text(sheetsText("filter.noValues")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      }
    }
  }

  private var conditions: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(sheetsText("filter.condition")) {
        NessieSelect(
          sheetsText("filter.condition"), selection: $condition,
          options: DocsSheetCondition.allCases.map { NessieOption($0, sheetsText("condition." + $0.rawValue)) })
      }
      if condition.operands > 0 {
        NessieFormField(sheetsText("filter.value")) { NessieTextField(sheetsText("filter.value"), text: $first) }
      }
      if condition.operands > 1 {
        NessieFormField(sheetsText("filter.andValue")) {
          NessieTextField(sheetsText("filter.andValue"), text: $second)
        }
      }
    }
    .nessiePageMargin()
  }

  private func apply() {
    if byCondition {
      session.setFilter(column: column, by: .condition(condition, first, second))
    } else {
      session.setFilter(column: column, by: .values(chosen.sorted(), blanks: blanks))
    }
    close()
  }

  private func sort(_ descending: Bool) {
    session.sort(range, keys: [DocsSheetSortKey(column: column, isDescending: descending)], hasHeader: true)
    close()
  }

  /// Every value of the column under its heading, the rows the filter hides included.
  @MainActor private func load() async {
    values = nil
    failed = false
    search = ""
    let kept = session.filter?.columns[column]
    if case .condition(let known, let one, let two) = kept {
      byCondition = true
      condition = known
      first = one
      second = two
    } else {
      byCondition = false
    }
    guard let api = session.api, range.bottom > range.top else {
      values = []
      return
    }
    let block = NessieSheetRange(top: range.top + 1, left: column, bottom: range.bottom, right: column)
    do {
      let found = try await api.get(session.path.values(sheet: session.sheet, range: block), forceNetwork: true)
      guard !Task.isCancelled else { return }
      let all = found["values"].items.map(\.text)
      isTruncated = found["truncated"].yes
      if case .values(let kept, let withBlanks) = kept {
        chosen = Set(kept)
        blanks = withBlanks
      } else {
        chosen = Set(all)
        blanks = true
      }
      values = all
    } catch {
      if !Task.isCancelled { failed = true }
    }
  }
}

/// What the filter lets through, a chip for each column, with a way to take each away.
struct DocsSheetFilterChips: View {
  @ObservedObject var session: DocsSheetSession
  let filter: DocsSheetFilter

  var body: some View {
    NessieChipStrip {
      Text(sheetsText("filter.range", ["range": filter.range.name])).nessieText(.footnote, .inkMuted)
      ForEach(filter.columns.keys.sorted(), id: \.self) { column in
        if let criterion = filter.columns[column] {
          let label = DocsSheetFilter.label(criterion, column: session.heading(of: column, in: filter.range))
          if session.canWrite {
            NessieChip(label, icon: .filter, onRemove: { session.setFilter(column: column, by: nil) })
          } else {
            NessieChip(label, icon: .filter, onRemove: nil)
          }
        }
      }
      if session.canWrite {
        NessieButton(sheetsText("filter.reapply"), icon: .refresh, size: .compact) { session.reapplyFilter() }
        NessieButton(sheetsText("filter.clearAll"), size: .compact) { session.clearFilter() }
      }
    }
    .disabled(session.isMoving)
  }
}

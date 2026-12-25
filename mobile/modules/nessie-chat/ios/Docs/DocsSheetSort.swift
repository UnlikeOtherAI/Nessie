import NessieUI
import SwiftUI

/// Sorting the selected block by one column or several, as the web's dialog does it.
/// The same page lives in docs/DocsSheetSort.kt.
struct DocsSheetSort: View {
  @ObservedObject var session: DocsSheetSession
  @Binding var keys: [DocsSheetSortKey]
  @Binding var hasHeader: Bool

  var body: some View {
    let range = session.sortable
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if session.selection.isOneCell {
        NessieNotice(sheetsText("sort.oneCell"), tone: .warning).nessiePageMargin()
      } else {
        NessieSwitchRow(sheetsText("sort.header"), isOn: $hasHeader)
        ForEach(Array($keys.enumerated()), id: \.element.id) { place, key in
          line(place, key, range)
        }
        if keys.count < range.right - range.left + 1 {
          NessieButton(sheetsText("sort.add"), icon: .plus, fullWidth: true) {
            let used = Set(keys.map(\.column))
            let next = (range.left...range.right).first { !used.contains($0) }
            keys.append(DocsSheetSortKey(column: next ?? range.left))
          }
          .nessiePageMargin()
        }
        Text(sheetsText("sort.formulas")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      }
    }
    .task {
      keys = [DocsSheetSortKey(column: range.left)]
      await session.readHeadings(of: range)
    }
  }

  private func line(_ place: Int, _ key: Binding<DocsSheetSortKey>, _ range: NessieSheetRange) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(sheetsText(place == 0 ? "sort.by" : "sort.then")) {
        NessieSelect(sheetsText("sort.by"), selection: key.column, options: columns(range))
      }
      HStack(spacing: NessieSpace.s8) {
        NessieSegmentedControl(sheetsText("sort.direction"), selection: key.isDescending, options: [
          NessieOption(false, sheetsText("sort.up")), NessieOption(true, sheetsText("sort.down"))
        ])
        if keys.count > 1 {
          NessieIconButton(.trash, label: sheetsText("sort.remove", ["number": String(place + 1)])) {
            keys.removeAll { $0.id == key.wrappedValue.id }
          }
        }
      }
    }
    .nessiePageMargin()
  }

  private func columns(_ range: NessieSheetRange) -> [NessieOption<Int>] {
    // A person sorts by a column they can name; past the first few hundred nobody reads the list.
    (range.left...min(range.right, range.left + 255)).map { column in
      let letters = sheetsText("columnNamed", ["column": NessieSheetCell.columnName(column)])
      let heading = hasHeader ? session.heading(of: column, in: range) : letters
      return NessieOption(column, heading == letters ? letters : heading + " (" + letters + ")")
    }
  }
}

extension DocsSheetSession {
  /// The part of the selection that holds anything.
  var sortable: NessieSheetRange {
    DocsSheetRules.used(selection, rows: layout?.usedRows ?? 1, columns: layout?.usedColumns ?? 1)
  }
}

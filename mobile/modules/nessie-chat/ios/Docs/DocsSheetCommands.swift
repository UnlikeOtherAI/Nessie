import NessieUI
import SwiftUI

/// Which of a spreadsheet's own pages is open over it.
enum DocsSheetPanel: String, Identifiable {
  case format, sort, filter, sheets, size, details
  var id: String { rawValue }
}

/// The commands a person reaches for most, under the sheet. The rest is in the menu of the bar above it.
/// The same bar lives in docs/DocsSheetCommands.kt.
struct DocsSheetBar: View {
  @ObservedObject var session: DocsSheetSession
  let open: (DocsSheetPanel) -> Void

  var body: some View {
    HStack(spacing: NessieSpace.s0) {
      if session.canWrite {
        button(.undo, "undo", disabled: !session.canUndo) { session.undo() }
        button(.redo, "redo", disabled: !session.canRedo) { session.redo() }
        button(.textFormat, "format", disabled: session.isMoving) { open(.format) }
        NessieMenu(sections: DocsSheetCommands(session: session, open: open).cells) {
          NessieIcon(.rows, size: .lg, label: sheetsText("cells"))
            .frame(maxWidth: .infinity, minHeight: NessieSize.touchTarget)
            .contentShape(Rectangle())
        }
        .disabled(session.isMoving)
        button(.filter, "filter", disabled: session.isMoving) { open(.filter) }
      }
      button(.search, "find.find", disabled: false) { session.find.isOpen.toggle() }
      button(.layers, "sheets", disabled: false) { open(.sheets) }
    }
  }

  private func button(
    _ icon: NessieIconName, _ key: String, disabled: Bool, action: @escaping () -> Void
  ) -> some View {
    NessieIconButton(icon, label: sheetsText(key), action: action)
      .frame(maxWidth: .infinity)
      .disabled(disabled)
  }
}

/// What can be done to the selected cells, and to the rows and columns they stand in.
@MainActor struct DocsSheetCommands {
  let session: DocsSheetSession
  let open: (DocsSheetPanel) -> Void

  var cells: [[NessieMenuItem]] {
    let selection = session.selection
    let allRows = selection.top == 1 && selection.bottom >= session.rows
    let allColumns = selection.left == 1 && selection.right >= session.columns
    var sections = [clipboard, clearing]
    // A whole column is a selection of columns: there is nothing to do to all of its rows.
    if !allRows { sections.append(lines(.rows)) }
    if !allColumns { sections.append(lines(.columns)) }
    sections.append([NessieMenuItem(sheetsText("size"), icon: .ruler) { open(.size) }] + freezing)
    return sections
  }

  private var clipboard: [NessieMenuItem] {
    [
      NessieMenuItem(sheetsText("copy"), icon: .copy) { Task { await session.copy(cutting: false) } },
      NessieMenuItem(sheetsText("cut")) { Task { await session.copy(cutting: true) } },
      NessieMenuItem(sheetsText("paste")) { session.paste() }
    ]
  }

  private var clearing: [NessieMenuItem] {
    [
      NessieMenuItem(sheetsText("clear.contents"), icon: .close) { session.clear("contents") },
      NessieMenuItem(sheetsText("clear.all")) { session.clear("all") }
    ]
  }

  private func lines(_ axis: DocsSheetSession.Axis) -> [NessieMenuItem] {
    let chosen = session.lines(axis)
    let word = axis.rawValue
    var items = [
      NessieMenuItem(sheetsCount(word + ".insertBefore", chosen.count), icon: .plus) {
        session.insert(axis, after: false)
      },
      NessieMenuItem(sheetsCount(word + ".insertAfter", chosen.count)) { session.insert(axis, after: true) },
      NessieMenuItem(sheetsText(word + ".moveBefore"), disabled: chosen.start == 1) { session.move(axis, by: -1) },
      NessieMenuItem(sheetsText(word + ".moveAfter")) { session.move(axis, by: 1) },
      NessieMenuItem(sheetsCount(word + ".hide", chosen.count), icon: .eyeOff) { session.hide(axis, true) }
    ]
    if hides(axis, chosen) {
      items.append(NessieMenuItem(sheetsText(word + ".show"), icon: .eye) { session.hide(axis, false) })
    }
    items.append(NessieMenuItem(sheetsCount(word + ".delete", chosen.count), icon: .trash, destructive: true) {
      session.delete(axis)
    })
    return items
  }

  /// Hidden lines have no place to tap, so they are shown again from a selection that runs over them.
  private func hides(_ axis: DocsSheetSession.Axis, _ chosen: (start: Int, count: Int)) -> Bool {
    let runs = axis == .rows ? session.layout?.rowSizes : session.layout?.columnSizes
    return (runs ?? []).contains {
      $0.size == 0 && $0.start < chosen.start + chosen.count && $0.end >= chosen.start
    }
  }

  private var freezing: [NessieMenuItem] {
    let last = session.selection.last
    let rows = session.layout?.frozenRows ?? 0
    let columns = session.layout?.frozenColumns ?? 0
    var items = [
      NessieMenuItem(sheetsText("freeze.rows", ["row": String(last.row)]), icon: .pin, disabled: last.row > 1_000) {
        session.freeze(rows: last.row, columns: columns)
      },
      NessieMenuItem(
        sheetsText("freeze.columns", ["column": NessieSheetCell.columnName(last.column)]),
        disabled: last.column > 1_000
      ) { session.freeze(rows: rows, columns: last.column) }
    ]
    if rows + columns > 0 {
      items.append(NessieMenuItem(sheetsText("freeze.none")) { session.freeze(rows: 0, columns: 0) })
    }
    return items
  }
}

/// The height of the selected rows and the width of the selected columns, for whoever does not drag.
struct DocsSheetSizes: View {
  @ObservedObject var session: DocsSheetSession
  @State private var height = ""
  @State private var width = ""

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      field("size.height", $height, .rows)
      field("size.width", $width, .columns)
    }
    .nessiePageMargin()
    .disabled(session.isMoving)
    .onAppear {
      height = String(Int(size(.rows)))
      width = String(Int(size(.columns)))
    }
  }

  private func field(_ key: String, _ text: Binding<String>, _ axis: DocsSheetSession.Axis) -> some View {
    let size = Double(text.wrappedValue).flatMap { (8...2_000).contains($0) ? $0 : nil }
    return VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(sheetsText(key), help: sheetsText("size.help")) {
        NessieTextField(sheetsText(key), text: text, hasError: size == nil).keyboardType(.numberPad)
      }
      NessieButton(sheetsText("size.apply"), fullWidth: true) {
        guard let size else { return }
        let chosen = session.lines(axis)
        session.resize(axis, chosen.start...chosen.start + chosen.count - 1, to: size)
      }
      .disabled(size == nil)
    }
  }

  private func size(_ axis: DocsSheetSession.Axis) -> CGFloat {
    guard let layout = session.layout else { return 0 }
    let first = session.lines(axis).start
    let runs = axis == .rows ? layout.rowSizes : layout.columnSizes
    let own = runs.first { $0.start <= first && $0.end >= first && $0.size > 0 }?.size
    return own ?? CGFloat(axis == .rows ? layout.rowSize : layout.columnSize)
  }
}

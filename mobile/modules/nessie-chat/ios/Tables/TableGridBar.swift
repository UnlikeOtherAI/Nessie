import NessieUI
import SwiftUI
import UIKit

/// What can be done with the selected cells, under the grid: open the row's own page, copy, paste, open a
/// link, clear. While a cell is edited it finishes the edit instead, which a list of choices or a date has
/// no key for. The same bar lives in tables/TableGridBar.kt.
struct TableGridBar: View {
  @ObservedObject var grid: TableGridModel
  let openRow: (String) -> Void

  @Environment(\.openURL) private var openURL

  var body: some View {
    if let editing = grid.editing {
      HStack(spacing: NessieSpace.s8) {
        NessieIconButton(.close, label: sheetsText("cancel")) { grid.cancel() }
        Text(editing.column.name).nessieText(.label, .inkMuted).lineLimit(1).frame(maxWidth: .infinity)
        NessieIconButton(.check, label: sheetsText("grid.confirm"), variant: .filled) { grid.commit(moving: false) }
      }
    } else if let selection = grid.selection, let place = grid.at(selection.first) {
      HStack(spacing: NessieSpace.s8) {
        NessieButton(tablesText("grid.openRow"), size: .compact) { openRow(place.row.id) }
        NessieButton(sheetsText("copy"), size: .compact) { UIPasteboard.general.string = grid.copied() }
        if grid.canEdit {
          NessieButton(sheetsText("paste"), size: .compact) { paste() }
        }
        Spacer(minLength: NessieSpace.s0)
        let more = items(place)
        if !more.isEmpty { NessieMoreButton(items: more) }
      }
    }
  }

  private func items(_ place: (row: TableRow, column: TableColumn)) -> [NessieMenuItem] {
    var items: [NessieMenuItem] = []
    if let url = TableGridShape.address(place.column.type, place.row.values[place.column.key] ?? .null) {
      items.append(NessieMenuItem(tablesText("grid.openLink"), icon: .externalLink) { openURL(url) })
    }
    if grid.canEdit {
      items.append(NessieMenuItem(sheetsText("clear.contents"), icon: .close) { grid.clear() })
    }
    return items
  }

  private func paste() {
    guard let text = UIPasteboard.general.string else { return }
    Task { await grid.paste(text) }
  }
}

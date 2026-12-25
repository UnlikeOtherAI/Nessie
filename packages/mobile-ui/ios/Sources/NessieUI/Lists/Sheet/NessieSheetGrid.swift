import SwiftUI
import UIKit

/// A spreadsheet's grid. It scrolls both ways, keeps frozen rows and columns in place and draws only what is
/// on the screen, so the length of the sheet costs nothing.
///
/// One tap selects a cell and a second one asks to edit it. The round handles stretch the selection, a
/// heading selects its whole row or column, and a selected column has a grip for its width. The host owns
/// the values and the selection, and fetches what `onShow` says is on the screen.
///
/// With `records` the same grid is a table: named columns, rows with a box to tick and a line of totals. With
/// an `editor` a field lies over one cell while its value is changed.
public struct NessieSheetGrid: View {
  @Environment(\.nessiePalette) private var palette
  @ScaledMetric(relativeTo: .footnote) private var textScale: CGFloat = 1
  @State private var place: SheetPlace?
  private let rows: NessieSheetAxis
  private let columns: NessieSheetAxis
  private let labels: NessieSheetLabels
  private let selection: NessieSheetRange?
  private let people: [NessieSheetPerson]
  private let records: NessieSheetRecords?
  private let editor: NessieSheetEditor?
  private let value: (NessieSheetCell) -> NessieSheetValue?
  private let onSelect: (NessieSheetRange) -> Void
  private let onEdit: ((NessieSheetCell) -> Void)?
  private let onResize: ((ClosedRange<Int>, CGFloat) -> Void)?
  private let onShow: ([NessieSheetRange]) -> Void

  /// `onEdit` and `onResize` are left out for someone who may only read. `onShow` gives one block of cells
  /// for each part the frozen rows and columns split the sheet into.
  public init(
    rows: NessieSheetAxis, columns: NessieSheetAxis, labels: NessieSheetLabels,
    selection: NessieSheetRange?, people: [NessieSheetPerson] = [], records: NessieSheetRecords? = nil,
    editor: NessieSheetEditor? = nil,
    onSelect: @escaping (NessieSheetRange) -> Void, onEdit: ((NessieSheetCell) -> Void)? = nil,
    onResize: ((ClosedRange<Int>, CGFloat) -> Void)? = nil,
    onShow: @escaping ([NessieSheetRange]) -> Void = { _ in },
    value: @escaping (NessieSheetCell) -> NessieSheetValue?
  ) {
    self.rows = rows
    self.columns = columns
    self.labels = labels
    self.selection = selection
    self.people = people
    self.records = records
    self.editor = editor
    self.onSelect = onSelect
    self.onEdit = onEdit
    self.onResize = onResize
    self.onShow = onShow
    self.value = value
  }

  public var body: some View {
    Surface(grid: self, contents: SheetContents(
      value: value, selection: selection, people: people, palette: palette, scale: textScale,
      resizes: onResize != nil, records: records), place: $place)
      .overlay(alignment: .topLeading) {
        if let editor, let place { SheetEditorFrame(editor: editor, place: place).id(editor.cell) }
      }
  }

  private struct Surface: UIViewRepresentable {
    let grid: NessieSheetGrid
    let contents: SheetContents
    @Binding var place: SheetPlace?

    func makeUIView(context: Context) -> SheetSurface { SheetSurface() }

    func updateUIView(_ surface: SheetSurface, context: Context) {
      surface.labels = grid.labels
      surface.onSelect = grid.onSelect
      surface.onEdit = grid.onEdit
      surface.onResize = grid.onResize
      surface.onShow = grid.onShow
      surface.edited = grid.editor?.cell
      surface.onPlace = { place = $0 }
      surface.update(rows: grid.rows, columns: grid.columns, contents: contents)
    }
  }
}

import UIKit

/// What VoiceOver reads and does in a sheet. The drawing has no views, so each heading and cell on the
/// screen, and one more on every side, gets an element of its own.
final class SheetReading {
  /// One heading or cell. Reading one at the edge brings the next ones onto the screen.
  final class Element: UIAccessibilityElement {
    var hit = SheetHit.corner
    weak var surface: SheetSurface?

    override func accessibilityActivate() -> Bool {
      surface?.activate(hit)
      return surface != nil
    }

    override func accessibilityElementDidBecomeFocused() {
      surface?.reveal(hit)
    }

    override func accessibilityIncrement() { surface?.widen(hit, by: 1) }
    override func accessibilityDecrement() { surface?.widen(hit, by: -1) }
  }

  private var known: [String: Element] = [:]

  func elements(for surface: SheetSurface) -> [Element] {
    let view = surface.view
    var next: [String: Element] = [:]
    var order: [Element] = []
    func add(_ key: String, _ hit: SheetHit, _ frame: CGRect, _ dress: (Element) -> Void) {
      guard next[key] == nil else { return }
      let element = known[key] ?? Element(accessibilityContainer: surface)
      element.hit = hit
      element.surface = surface
      element.accessibilityFrameInContainerSpace = frame
      dress(element)
      next[key] = element
      order.append(element)
    }
    let labels = surface.labels
    let records = surface.records
    if records == nil || records?.onTick != nil {
      add("all", .corner, CGRect(origin: .zero, size: view.headings)) { element in
        element.accessibilityLabel = records?.labels.tickAll ?? labels.all
        element.accessibilityTraits = traits(records?.ticks == .all, adjusts: false)
      }
    }
    for pane in view.panes.reversed() { headings(of: pane, on: surface, add: add) }
    for pane in view.panes.reversed() { cells(of: pane, on: surface, add: add) }
    if let records { for pane in view.panes.reversed() { totals(records, of: pane, on: surface, add: add) } }
    known = next
    return order
  }

  private typealias Add = (String, SheetHit, CGRect, (Element) -> Void) -> Void

  private func headings(of pane: SheetPane, on surface: SheetSurface, add: Add) {
    let view = surface.view
    let selection = surface.selection
    for column in pane.columns where view.columns.size(of: column) > 0 {
      let frame = CGRect(
        x: pane.origin.x + view.columns.offset(of: column), y: 0,
        width: view.columns.size(of: column), height: view.headings.height)
      add("c\(column)", .column(column), frame) { element in
        element.accessibilityLabel = surface.records?.heading(column)?.name
          ?? surface.labels.column + " " + NessieSheetCell.columnName(column)
        let whole = selection.map { $0.covers(rows: view.rows.count) && ($0.left...$0.right).contains(column) }
        element.accessibilityTraits = traits(whole == true, adjusts: surface.canResize)
        element.accessibilityValue = surface.canResize ? "\(Int(view.columns.size(of: column).rounded()))" : nil
      }
    }
    for row in pane.rows where view.rows.size(of: row) > 0 {
      let frame = CGRect(
        x: 0, y: pane.origin.y + view.rows.offset(of: row),
        width: view.headings.width, height: view.rows.size(of: row))
      add("r\(row)", .row(row), frame) { element in
        if let records = surface.records, records.onTick != nil {
          element.accessibilityLabel = records.labels.tick + " \(row)"
          element.accessibilityTraits = traits(records.isTicked(row), adjusts: false)
          return
        }
        element.accessibilityLabel = surface.labels.row + " \(row)"
        let whole = selection.map { $0.covers(columns: view.columns.count) && ($0.top...$0.bottom).contains(row) }
        element.accessibilityTraits = traits(whole == true, adjusts: false)
      }
    }
  }

  private func totals(_ records: NessieSheetRecords, of pane: SheetPane, on surface: SheetSurface, add: Add) {
    let view = surface.view
    guard view.footing > 0 else { return }
    for column in pane.columns where view.columns.size(of: column) > 0 {
      guard let heading = records.heading(column), let footing = records.footing(column) else { continue }
      let frame = CGRect(
        x: pane.origin.x + view.columns.offset(of: column), y: view.size.height - view.footing,
        width: view.columns.size(of: column), height: view.footing)
      add("f\(column)", .footing(column), frame) { element in
        element.accessibilityLabel = heading.name + ", " + records.labels.footing
        element.accessibilityValue = [footing.name, footing.text].filter { !$0.isEmpty }.joined(separator: " ")
        element.accessibilityTraits = records.onFooting == nil ? .staticText : .button
      }
    }
  }

  private func traits(_ isSelected: Bool, adjusts: Bool) -> UIAccessibilityTraits {
    var traits: UIAccessibilityTraits = adjusts ? [.button, .adjustable] : .button
    if isSelected { traits.insert(.selected) }
    return traits
  }

  private func cells(of pane: SheetPane, on surface: SheetSurface, add: Add) {
    let view = surface.view
    let rows = max(1, pane.rows.lowerBound - 1)...min(view.rows.count, pane.rows.upperBound + 1)
    let columns = max(1, pane.columns.lowerBound - 1)...min(view.columns.count, pane.columns.upperBound + 1)
    for row in rows where view.rows.size(of: row) > 0 {
      for column in columns where view.columns.size(of: column) > 0 {
        let cell = NessieSheetCell(row: row, column: column)
        add(cell.name, .cell(cell), view.frame(NessieSheetRange(cell), in: pane)) { element in
          element.accessibilityLabel = surface.records?.heading(column).map { "\($0.name), \(row)" } ?? cell.name
          element.accessibilityValue = reading(cell, on: surface)
          element.accessibilityTraits = surface.selection?.contains(cell) == true ? .selected : .none
          element.accessibilityCustomActions = surface.selection == nil ? nil : surface.extensions
        }
      }
    }
  }

  /// The value, the formula behind it, and who else is there.
  private func reading(_ cell: NessieSheetCell, on surface: SheetSurface) -> String {
    let value = surface.contents.value(cell)
    let words = value?.text ?? ""
    let formula = value?.formula.map { surface.labels.formula + " " + $0 }
    let people = surface.contents.people.filter { $0.range.contains(cell) }.map(\.name)
    return ([words.isEmpty ? surface.labels.empty : words, formula].compactMap { $0 } + people)
      .joined(separator: ", ")
  }
}

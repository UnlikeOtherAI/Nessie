import SwiftUI
import UIKit

/// Everything a drawing of the sheet needs. The surface keeps one and replaces it when the host changes.
struct SheetContents {
  var value: (NessieSheetCell) -> NessieSheetValue? = { _ in nil }
  var selection: NessieSheetRange?
  var people: [NessieSheetPerson] = []
  var palette = NessieTheme.light.content
  /// How much larger than usual the reader wants text. Rows and columns grow with it.
  var scale: CGFloat = 1
  var resizes = false
  var records: NessieSheetRecords?
}

/// Draws the part of a sheet that is on the screen. The work depends on the screen, never on the sheet.
final class SheetPainter {
  var contents = SheetContents() {
    didSet {
      if contents.palette != oldValue.palette || contents.scale != oldValue.scale { forget() }
    }
  }
  private var texts: [TextKey: NSAttributedString] = [:]
  private var inks: [NessieSheetLook: UIColor] = [:]

  private struct TextKey: Hashable {
    let text: String
    let look: NessieSheetLook
    let isPending: Bool
    let kind: NessieSheetValue.Kind
  }

  private func forget() {
    texts.removeAll(keepingCapacity: true)
    inks.removeAll(keepingCapacity: true)
  }

  func color(_ role: NessieColorRole) -> UIColor { UIColor(contents.palette[role]) }

  // MARK: Parts

  func draw(_ view: SheetViewport, in context: CGContext) {
    context.setFillColor(color(.surface).cgColor)
    context.fill(CGRect(origin: .zero, size: view.size))
    for pane in view.panes {
      context.saveGState()
      context.clip(to: pane.clip)
      cells(view, pane, in: context)
      others(view, pane, in: context)
      selected(view, pane, in: context)
      context.restoreGState()
    }
    headings(view, in: context)
    frozenLines(view, in: context)
    handles(view, in: context)
  }

  private func cells(_ view: SheetViewport, _ pane: SheetPane, in context: CGContext) {
    let shown = shownCells(view, pane)
    ticked(view, pane, in: context)
    for cell in shown where cell.value?.look.fill != nil || cell.value?.isMarked == true {
      if let fill = cell.value?.look.fill {
        context.setFillColor(UIColor(fill).cgColor)
        context.fill(cell.frame)
      }
      if cell.value?.isMarked == true {
        context.setFillColor(color(.warningSoft).cgColor)
        context.fill(cell.frame)
      }
    }
    lines(view, pane, in: context)
    for cell in shown {
      guard let value = cell.value else { continue }
      borders(value.look, around: cell.frame, in: context)
    }
    for (index, cell) in shown.enumerated() {
      guard let value = cell.value else { continue }
      let free = contents.records == nil ? room(after: index, in: shown) : 0
      content(value, in: cell.frame, free: free, context: context)
    }
  }

  private func content(_ value: NessieSheetValue, in frame: CGRect, free: CGFloat, context: CGContext) {
    switch value.kind {
    case .check: check(value, in: frame, context: context)
    case .choice: choice(value, in: frame, context: context)
    case .text, .number, .boolean, .error, .link:
      if !value.text.isEmpty { write(value, in: frame, free: free, context: context) }
    }
  }

  private struct ShownCell {
    let row: Int
    let frame: CGRect
    let value: NessieSheetValue?
  }

  private func shownCells(_ view: SheetViewport, _ pane: SheetPane) -> [ShownCell] {
    var shown: [ShownCell] = []
    for row in pane.rows {
      let height = view.rows.size(of: row)
      guard height > 0 else { continue }
      let top = pane.origin.y + view.rows.offset(of: row)
      for column in pane.columns {
        let width = view.columns.size(of: column)
        guard width > 0 else { continue }
        let left = pane.origin.x + view.columns.offset(of: column)
        let cell = NessieSheetCell(row: row, column: column)
        shown.append(ShownCell(
          row: row, frame: CGRect(x: left, y: top, width: width, height: height), value: contents.value(cell)))
      }
    }
    return shown
  }

  /// Words run on over the empty cells beside them, as in any spreadsheet.
  private func room(after index: Int, in cells: [ShownCell]) -> CGFloat {
    var width: CGFloat = 0
    var next = index + 1
    while next < cells.count, cells[next].row == cells[index].row, cells[next].value?.text.isEmpty ?? true {
      width += cells[next].frame.width
      next += 1
    }
    return width
  }

  private func lines(_ view: SheetViewport, _ pane: SheetPane, in context: CGContext) {
    let end = view.frame(
      NessieSheetRange(top: 1, left: 1, bottom: view.rows.count, right: view.columns.count), in: pane)
    let right = min(pane.clip.maxX, end.maxX)
    let bottom = min(pane.clip.maxY, end.maxY)
    context.setFillColor(color(.divider).cgColor)
    let width = NessieSize.borderWidth / 2
    for row in pane.rows where view.rows.size(of: row) > 0 {
      let edge = pane.origin.y + view.rows.offset(of: row + 1)
      context.fill(CGRect(x: pane.clip.minX, y: edge - width, width: right - pane.clip.minX, height: width))
    }
    for column in pane.columns where view.columns.size(of: column) > 0 {
      let edge = pane.origin.x + view.columns.offset(of: column + 1)
      context.fill(CGRect(x: edge - width, y: pane.clip.minY, width: width, height: bottom - pane.clip.minY))
    }
  }

  // MARK: One cell

  private func borders(_ look: NessieSheetLook, around frame: CGRect, in context: CGContext) {
    let corners = [
      CGPoint(x: frame.minX, y: frame.minY), CGPoint(x: frame.maxX, y: frame.minY),
      CGPoint(x: frame.maxX, y: frame.maxY), CGPoint(x: frame.minX, y: frame.maxY)
    ]
    for (index, edge) in [look.top, look.right, look.bottom, look.left].enumerated() {
      guard let edge else { continue }
      context.saveGState()
      context.setStrokeColor((edge.color.map { UIColor($0) } ?? color(.ink)).cgColor)
      let from = corners[index]
      let end = corners[(index + 1) % 4]
      switch edge.style {
      case .thin: context.setLineWidth(NessieSize.borderWidth)
      case .medium: context.setLineWidth(NessieSpace.s2)
      case .thick: context.setLineWidth(NessieSize.focusRing)
      case .dotted:
        context.setLineWidth(NessieSize.borderWidth)
        context.setLineDash(phase: 0, lengths: [NessieSpace.s2, NessieSpace.s2])
      case .double:
        context.setLineWidth(NessieSize.borderWidth)
        let shift = index % 2 == 0 ? CGPoint(x: 0, y: NessieSpace.s2) : CGPoint(x: NessieSpace.s2, y: 0)
        context.move(to: CGPoint(x: from.x + shift.x, y: from.y + shift.y))
        context.addLine(to: CGPoint(x: end.x + shift.x, y: end.y + shift.y))
      }
      context.move(to: from)
      context.addLine(to: end)
      context.strokePath()
      context.restoreGState()
    }
  }

  private func ink(_ look: NessieSheetLook) -> UIColor {
    if let known = inks[look] { return known }
    let ink: UIColor
    if let own = look.ink {
      ink = UIColor(own)
    } else if let fill = look.fill {
      // The host's fill does not follow the theme, so the text on it cannot either.
      ink = UIColor((SheetPainter.isDark(UIColor(fill)) ? NessieTheme.dark : NessieTheme.light).content.ink)
    } else {
      ink = color(.ink)
    }
    inks[look] = ink
    return ink
  }

  static func isDark(_ color: UIColor) -> Bool {
    var red: CGFloat = 0
    var green: CGFloat = 0
    var blue: CGFloat = 0
    guard color.getRed(&red, green: &green, blue: &blue, alpha: nil) else { return false }
    return 0.299 * red + 0.587 * green + 0.114 * blue < 0.5
  }

  private func font(_ look: NessieSheetLook) -> UIFont {
    let size = NessieSize.sheetText * contents.scale * look.textScale
    let plain = UIFont.monospacedDigitSystemFont(ofSize: size, weight: look.bold ? .semibold : .regular)
    guard look.italic, let slanted = plain.fontDescriptor.withSymbolicTraits(
      look.bold ? [.traitItalic, .traitBold] : .traitItalic) else { return plain }
    return UIFont(descriptor: slanted, size: size)
  }

  func text(_ value: NessieSheetValue) -> NSAttributedString {
    let key = TextKey(text: value.text, look: value.look, isPending: value.isPending, kind: value.kind)
    if let known = texts[key] { return known }
    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = value.look.wraps ? alignment(value) : .left
    let cut: NSLineBreakMode = contents.records == nil ? .byClipping : .byTruncatingTail
    paragraph.lineBreakMode = value.look.wraps ? .byWordWrapping : cut
    var tint = ink(value.look)
    if value.kind == .error { tint = color(.dangerText) }
    if value.kind == .link { tint = color(.link) }
    if value.isPending { tint = tint.withAlphaComponent(NessieOpacity.pressed) }
    var attributes: [NSAttributedString.Key: Any] = [
      .font: font(value.look), .foregroundColor: tint, .paragraphStyle: paragraph
    ]
    if value.look.underline { attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue }
    if value.look.strike { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
    let made = NSAttributedString(string: value.text, attributes: attributes)
    if texts.count > 4000 { texts.removeAll(keepingCapacity: true) }
    texts[key] = made
    return made
  }

  private func side(_ value: NessieSheetValue) -> NessieSheetLook.Side {
    if let side = value.look.side { return side }
    switch value.kind {
    case .text, .choice, .link: return .leading
    case .number: return .trailing
    case .boolean, .error, .check: return .center
    }
  }

  private func alignment(_ value: NessieSheetValue) -> NSTextAlignment {
    switch side(value) {
    case .leading: return .left
    case .center: return .center
    case .trailing: return .right
    }
  }

  private func write(_ value: NessieSheetValue, in frame: CGRect, free: CGFloat, context: CGContext) {
    let words = text(value)
    var inside = frame.insetBy(dx: NessieSpace.s4, dy: 0)
    guard inside.width > 0 else { return }
    var needed = words.size()
    if value.look.wraps {
      let limit = CGSize(width: inside.width, height: .greatestFiniteMagnitude)
      needed = words.boundingRect(with: limit, options: .usesLineFragmentOrigin, context: nil).size
      needed.width = inside.width
    } else if value.kind == .number, needed.width > inside.width {
      hashes(value, in: inside, frame: frame, context: context)
      return
    } else if value.kind == .text, side(value) == .leading {
      inside.size.width += free
    }
    let place = CGPoint(
      x: left(value, width: needed.width, in: inside), y: top(value.look, height: needed.height, in: frame))
    context.saveGState()
    context.clip(to: CGRect(x: frame.minX, y: frame.minY, width: inside.maxX - frame.minX, height: frame.height))
    words.draw(
      with: CGRect(x: place.x, y: place.y, width: inside.maxX - place.x, height: needed.height),
      options: contents.records == nil ? .usesLineFragmentOrigin : [.usesLineFragmentOrigin, .truncatesLastVisibleLine],
      context: nil)
    context.restoreGState()
  }

  private func left(_ value: NessieSheetValue, width: CGFloat, in inside: CGRect) -> CGFloat {
    guard width < inside.width else { return inside.minX }
    switch side(value) {
    case .leading: return inside.minX
    case .center: return inside.midX - width / 2
    case .trailing: return inside.maxX - width
    }
  }

  private func top(_ look: NessieSheetLook, height: CGFloat, in frame: CGRect) -> CGFloat {
    guard height < frame.height else { return frame.minY }
    switch look.level {
    case .top: return min(frame.minY + NessieSpace.s4, frame.maxY - height)
    case .middle: return frame.midY - height / 2
    case .bottom: return max(frame.maxY - height - NessieSpace.s4, frame.minY)
    }
  }

  /// A number that does not fit is never cut short: half of a number is a wrong number.
  private func hashes(_ value: NessieSheetValue, in inside: CGRect, frame: CGRect, context: CGContext) {
    var short = value
    short.text = "#"
    let one = max(1, text(short).size().width)
    short.text = String(repeating: "#", count: max(1, Int(inside.width / one)))
    let mark = text(short)
    mark.draw(at: CGPoint(x: inside.minX, y: frame.midY - mark.size().height / 2))
  }
}

// MARK: - Selections, headings and handles

extension SheetPainter {
  private func selected(_ view: SheetViewport, _ pane: SheetPane, in context: CGContext) {
    guard let range = contents.selection else { return }
    let frame = view.frame(range, in: pane)
    if !range.isOneCell {
      context.setFillColor(color(.accentSoft).cgColor)
      context.fill(frame)
    }
    context.setStrokeColor(color(.accent).cgColor)
    context.setLineWidth(NessieSpace.s2)
    context.stroke(frame.insetBy(dx: NessieSize.borderWidth, dy: NessieSize.borderWidth))
  }

  private func others(_ view: SheetViewport, _ pane: SheetPane, in context: CGContext) {
    for person in contents.people {
      let frame = view.frame(person.range, in: pane)
      guard frame.intersects(pane.clip) else { continue }
      let tint = UIColor(person.color)
      context.saveGState()
      context.setFillColor(tint.withAlphaComponent(0.13).cgColor)
      context.fill(frame)
      context.setStrokeColor(tint.cgColor)
      context.setLineWidth(NessieSpace.s2)
      if person.draft != nil { context.setLineDash(phase: 0, lengths: [NessieSpace.s4, NessieSpace.s4]) }
      context.stroke(frame.insetBy(dx: NessieSize.borderWidth, dy: NessieSize.borderWidth))
      context.restoreGState()
      tag(person, above: frame, in: pane.clip, tint: tint, context: context)
    }
  }

  private func tag(
    _ person: NessieSheetPerson, above frame: CGRect, in clip: CGRect, tint: UIColor, context: CGContext
  ) {
    let words = person.draft.map { $0.isEmpty ? person.name : person.name + ": " + $0 } ?? person.name
    let ink = (SheetPainter.isDark(tint) ? NessieTheme.dark : NessieTheme.light).content.ink
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineBreakMode = .byTruncatingTail
    let text = NSAttributedString(string: words, attributes: [
      .font: UIFont.systemFont(ofSize: NessieSize.sheetText * contents.scale * 0.85, weight: .semibold),
      .foregroundColor: UIColor(ink), .paragraphStyle: paragraph
    ])
    let size = text.size()
    let width = min(size.width, clip.width / 2)
    let height = size.height + NessieSpace.s2
    let above = frame.minY - height >= clip.minY
    let place = CGRect(
      x: min(max(frame.minX, clip.minX), clip.maxX - width - NessieSpace.s8),
      y: above ? frame.minY - height : frame.maxY,
      width: width + NessieSpace.s8, height: height)
    context.setFillColor(tint.cgColor)
    context.fill(place)
    text.draw(
      with: place.insetBy(dx: NessieSpace.s4, dy: NessieSize.borderWidth),
      options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], context: nil)
  }

  private func headings(_ view: SheetViewport, in context: CGContext) {
    let heads = view.headings
    let bars = [
      CGRect(x: 0, y: 0, width: view.size.width, height: heads.height),
      CGRect(x: 0, y: 0, width: heads.width, height: view.size.height)
    ]
    context.setFillColor(color(.surfaceSunken).cgColor)
    context.fill(bars)
    var columns: Set<Int> = []
    var rows: Set<Int> = []
    for pane in view.panes {
      let across = CGRect(x: pane.clip.minX, y: 0, width: pane.clip.width, height: heads.height)
      for column in pane.columns where view.columns.size(of: column) > 0 && columns.insert(column).inserted {
        let left = pane.origin.x + view.columns.offset(of: column)
        let place = CGRect(x: left, y: 0, width: view.columns.size(of: column), height: heads.height)
        let state = contents.selection.map { ($0.left...$0.right).contains(column) } ?? false
        if let own = contents.records?.heading(column) {
          heading(own, in: place, clip: across, isSelected: state, context: context)
        } else {
          heading(NessieSheetCell.columnName(column), in: place, clip: across, isSelected: state, context: context)
        }
      }
      let down = CGRect(x: 0, y: pane.clip.minY, width: heads.width, height: pane.clip.height)
      for row in pane.rows where view.rows.size(of: row) > 0 && rows.insert(row).inserted {
        let top = pane.origin.y + view.rows.offset(of: row)
        let place = CGRect(x: 0, y: top, width: heads.width, height: view.rows.size(of: row))
        let state = contents.selection.map { ($0.top...$0.bottom).contains(row) } ?? false
        if contents.records?.onTick != nil {
          tick(row, in: place, clip: down, isSelected: state, context: context)
        } else {
          heading(String(row), in: place, clip: down, isSelected: state, context: context)
        }
      }
    }
    totals(view, in: context)
    context.setFillColor(color(.borderStrong).cgColor)
    context.fill(CGRect(x: 0, y: heads.height - 0.5, width: view.size.width, height: 0.5))
    context.fill(CGRect(x: heads.width - 0.5, y: 0, width: 0.5, height: view.size.height))
  }

  private func heading(_ name: String, in place: CGRect, clip: CGRect, isSelected: Bool, context: CGContext) {
    context.saveGState()
    context.clip(to: clip)
    plate(place, isSelected: isSelected, in: context)
    let text = NSAttributedString(string: name, attributes: [
      .font: UIFont.monospacedDigitSystemFont(
        ofSize: NessieSize.sheetText * contents.scale * 0.92, weight: isSelected ? .semibold : .regular),
      .foregroundColor: color(isSelected ? .ink : .inkMuted)
    ])
    let size = text.size()
    text.draw(at: CGPoint(x: place.midX - size.width / 2, y: place.midY - size.height / 2))
    context.restoreGState()
  }

  /// The ground a heading stands on.
  func plate(_ place: CGRect, isSelected: Bool, in context: CGContext) {
    if isSelected {
      context.setFillColor(color(.accentSoft).cgColor)
      context.fill(place)
    }
    context.setFillColor(color(.divider).cgColor)
    context.fill(CGRect(x: place.maxX - 0.5, y: place.minY, width: 0.5, height: place.height))
    context.fill(CGRect(x: place.minX, y: place.maxY - 0.5, width: place.width, height: 0.5))
  }

  private func frozenLines(_ view: SheetViewport, in context: CGContext) {
    let frozen = view.frozenSize
    context.setFillColor(color(.borderStrong).cgColor)
    if frozen.height > 0 {
      let edge = view.headings.height + frozen.height
      context.fill(CGRect(x: 0, y: edge - 1, width: view.size.width, height: NessieSpace.s2))
    }
    if frozen.width > 0 {
      let edge = view.headings.width + frozen.width
      context.fill(CGRect(x: edge - 1, y: 0, width: NessieSpace.s2, height: view.size.height))
    }
  }

  private func handles(_ view: SheetViewport, in context: CGContext) {
    guard let range = contents.selection else { return }
    let ends = view.handles(range)
    let radius = NessieSize.sheetHandle / 2
    for place in [ends.first, ends.last].compactMap({ $0 }) {
      let ring = CGRect(x: place.x - radius, y: place.y - radius, width: radius * 2, height: radius * 2)
      context.setFillColor(color(.surface).cgColor)
      context.fillEllipse(in: ring)
      context.setFillColor(color(.accent).cgColor)
      context.fillEllipse(in: ring.insetBy(dx: NessieSpace.s2, dy: NessieSpace.s2))
    }
    let hasGrip = contents.records == nil && contents.resizes && range.covers(rows: view.rows.count)
    guard hasGrip, let edge = view.edge(ofColumn: range.right) else { return }
    let grip = CGRect(
      x: edge - NessieSize.focusRing, y: NessieSpace.s8,
      width: NessieSize.focusRing * 2, height: view.headings.height - NessieSpace.s16)
    context.setFillColor(color(.accent).cgColor)
    context.addPath(CGPath(
      roundedRect: grip, cornerWidth: NessieSize.focusRing, cornerHeight: NessieSize.focusRing, transform: nil))
    context.fillPath()
  }
}

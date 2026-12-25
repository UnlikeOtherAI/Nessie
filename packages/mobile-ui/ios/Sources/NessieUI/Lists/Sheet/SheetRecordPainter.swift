import UIKit

/// How the row numbers of a table of records are laid out: a box, then the number.
enum SheetTicks {
  static func width(rows: Int, scale: CGFloat) -> CGFloat {
    let digits = CGFloat(String(rows).count)
    return NessieSpace.s8 + NessieSize.iconMd + NessieSpace.s4
      + digits * NessieSize.sheetText * 0.62 * scale + NessieSpace.s8
  }

  static func box(in place: CGRect) -> CGRect {
    CGRect(
      x: place.minX + NessieSpace.s8, y: place.midY - NessieSize.iconMd / 2,
      width: NessieSize.iconMd, height: NessieSize.iconMd)
  }
}

// MARK: - What only a table of records draws

extension SheetPainter {
  private func symbol(_ name: NessieIconName, _ role: NessieColorRole, in box: CGRect) {
    let size = UIImage.SymbolConfiguration(pointSize: box.height * 0.86, weight: .medium)
    guard let image = UIImage(systemName: name.symbol, withConfiguration: size)?
      .withTintColor(color(role), renderingMode: .alwaysOriginal) else { return }
    let share = min(1, box.width / max(1, image.size.width), box.height / max(1, image.size.height))
    let width = image.size.width * share
    let height = image.size.height * share
    image.draw(in: CGRect(x: box.midX - width / 2, y: box.midY - height / 2, width: width, height: height))
  }

  private func words(_ text: String, _ role: NessieColorRole, strong: Bool = false) -> NSAttributedString {
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineBreakMode = .byTruncatingTail
    return NSAttributedString(string: text, attributes: [
      .font: UIFont.monospacedDigitSystemFont(
        ofSize: NessieSize.sheetText * contents.scale, weight: strong ? .semibold : .regular),
      .foregroundColor: color(role), .paragraphStyle: paragraph
    ])
  }

  private func write(_ text: NSAttributedString, from left: CGFloat, to right: CGFloat, middle: CGFloat) {
    guard right > left else { return }
    let height = text.size().height
    text.draw(
      with: CGRect(x: left, y: middle - height / 2, width: right - left, height: height),
      options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], context: nil)
  }

  // MARK: Cells

  func ticked(_ view: SheetViewport, _ pane: SheetPane, in context: CGContext) {
    guard let records = contents.records, records.onTick != nil else { return }
    context.setFillColor(color(.accentSoft).cgColor)
    for row in pane.rows where records.isTicked(row) {
      let whole = NessieSheetRange(top: row, left: 1, bottom: row, right: view.columns.count)
      context.fill(view.frame(whole, in: pane).intersection(pane.clip))
    }
  }

  func check(_ value: NessieSheetValue, in frame: CGRect, context: CGContext) {
    context.saveGState()
    context.clip(to: frame)
    if value.isPending { context.setAlpha(NessieOpacity.pressed) }
    let side = NessieSize.iconMd
    let box = CGRect(x: frame.midX - side / 2, y: frame.midY - side / 2, width: side, height: side)
    symbol(value.isOn ? .checkboxOn : .checkboxOff, value.isOn ? .accent : .inkSubtle, in: box)
    context.restoreGState()
  }

  func choice(_ value: NessieSheetValue, in frame: CGRect, context: CGContext) {
    let room = frame.width - NessieSpace.s4 * 2
    guard !value.text.isEmpty, room > NessieSpace.s16 else { return }
    let words = text(value)
    let size = words.size()
    let width = min(room, size.width.rounded(.up) + NessieSpace.s16)
    let height = min(frame.height, size.height + NessieSpace.s6)
    let label = CGRect(x: frame.minX + NessieSpace.s4, y: frame.midY - height / 2, width: width, height: height)
    context.setFillColor(color(.surfacePressed).cgColor)
    context.addPath(CGPath(
      roundedRect: label, cornerWidth: height / 2, cornerHeight: height / 2, transform: nil))
    context.fillPath()
    write(words, from: label.minX + NessieSpace.s8, to: label.maxX - NessieSpace.s8 + 1, middle: label.midY)
  }

  // MARK: Headings

  func heading(
    _ heading: NessieSheetRecords.Heading, in place: CGRect, clip: CGRect, isSelected: Bool, context: CGContext
  ) {
    context.saveGState()
    context.clip(to: clip.intersection(place))
    plate(place, isSelected: isSelected, in: context)
    let small = NessieSize.iconSm
    func box(_ left: CGFloat) -> CGRect { CGRect(x: left, y: place.midY - small / 2, width: small, height: small) }
    var left = place.minX + NessieSpace.s8
    var right = place.maxX - NessieSpace.s8 - small
    symbol(.chevronDown, .inkSubtle, in: box(right).insetBy(dx: NessieSpace.s2, dy: NessieSpace.s2))
    if let mark = heading.mark {
      right -= small
      symbol(mark, .accent, in: box(right))
    }
    if let icon = heading.icon {
      symbol(icon, .inkSubtle, in: box(left))
      left += small + NessieSpace.s6
    }
    write(words(heading.name, .ink, strong: true), from: left, to: right - NessieSpace.s2, middle: place.midY)
    if contents.resizes {
      let grip = CGRect(
        x: place.maxX - NessieSpace.s4, y: place.midY - small / 2, width: NessieSpace.s2, height: small)
      context.setFillColor(color(.borderStrong).cgColor)
      context.fill(grip)
    }
    context.restoreGState()
  }

  func tick(_ row: Int, in place: CGRect, clip: CGRect, isSelected: Bool, context: CGContext) {
    guard let records = contents.records else { return }
    context.saveGState()
    context.clip(to: clip)
    plate(place, isSelected: isSelected, in: context)
    let isOn = records.isTicked(row)
    let box = SheetTicks.box(in: place)
    symbol(isOn ? .checkboxOn : .checkboxOff, isOn ? .accent : .inkSubtle, in: box)
    write(
      words(String(row), isSelected ? .ink : .inkMuted), from: box.maxX + NessieSpace.s4, to: place.maxX,
      middle: place.midY)
    context.restoreGState()
  }

  // MARK: Totals

  /// The box over the row boxes, and the line of totals.
  func totals(_ view: SheetViewport, in context: CGContext) {
    guard let records = contents.records else { return }
    if records.onTick != nil {
      let name: NessieIconName
      switch records.ticks {
      case .none: name = .checkboxOff
      case .some: name = .checkboxMixed
      case .all: name = .checkboxOn
      }
      symbol(name, records.ticks == .none ? .inkSubtle : .accent, in: SheetTicks.box(
        in: CGRect(origin: .zero, size: view.headings)))
    }
    guard view.footing > 0 else { return }
    let bar = CGRect(x: 0, y: view.size.height - view.footing, width: view.size.width, height: view.footing)
    context.setFillColor(color(.surfaceSunken).cgColor)
    context.fill(bar)
    var done: Set<Int> = []
    for pane in view.panes {
      for column in pane.columns where view.columns.size(of: column) > 0 && done.insert(column).inserted {
        guard let footing = records.footing(column) else { continue }
        let place = CGRect(
          x: pane.origin.x + view.columns.offset(of: column), y: bar.minY,
          width: view.columns.size(of: column), height: bar.height)
        context.saveGState()
        context.clip(to: CGRect(x: pane.clip.minX, y: bar.minY, width: pane.clip.width, height: bar.height))
        total(footing, in: place, context: context)
        context.restoreGState()
      }
    }
    context.setFillColor(color(.borderStrong).cgColor)
    context.fill(CGRect(x: 0, y: bar.minY, width: bar.width, height: 0.5))
  }

  private func total(_ footing: NessieSheetRecords.Footing, in place: CGRect, context: CGContext) {
    plate(place, isSelected: false, in: context)
    let inside = place.insetBy(dx: NessieSpace.s8, dy: 0)
    if footing.name.isEmpty {
      guard contents.records?.onFooting != nil else { return }
      let side = NessieSize.iconSm
      symbol(.plus, .inkSubtle, in: CGRect(
        x: inside.maxX - side, y: inside.midY - side / 2, width: side, height: side))
      return
    }
    // The answer is never cut short for the sake of its name.
    let answer = words(footing.text, .ink, strong: true)
    let width = min(inside.width, answer.size().width.rounded(.up))
    write(answer, from: inside.maxX - width, to: inside.maxX + 1, middle: inside.midY)
    write(
      words(footing.name, .inkSubtle), from: inside.minX, to: inside.maxX - width - NessieSpace.s6,
      middle: inside.midY)
  }
}

import SwiftUI
import UIKit

/// What every part of the email is drawn with: the page, how large, and the pictures the host has fetched.
struct EmailDrawing {
  var page: NessieEmailPage?
  var phone = true
  var scale: CGFloat = 1
  var pictures: [String: UIImage] = [:]
  /// Inside something as wide as what it holds, so nothing spreads to fill the room.
  var hugging = false

  func points(_ pixels: Double) -> CGFloat { CGFloat(pixels) * scale }

  func insets(_ frame: NessieEmailFrame) -> EdgeInsets {
    let padding = phone ? frame.phonePadding ?? frame.padding : frame.padding
    let line = frame.border?.width ?? 0
    return EdgeInsets(
      top: points(padding.top + line), leading: points(padding.left + line),
      bottom: points(padding.bottom + line), trailing: points(padding.right + line))
  }

  /// The device's own copy of a family when it has one, else the face a mail app without the web font shows.
  func font(_ face: NessieEmailFace, size: Double, weight: Int, italic: Bool = false) -> UIFont {
    let points = max(1, points(size))
    var font = Self.family(face, page: page).flatMap { UIFont(name: $0, size: points) }
      ?? .systemFont(ofSize: points)
    var traits: UIFontDescriptor.SymbolicTraits = []
    if weight >= 600 { traits.insert(.traitBold) }
    if italic { traits.insert(.traitItalic) }
    if !traits.isEmpty, let styled = font.fontDescriptor.withSymbolicTraits(traits) {
      font = UIFont(descriptor: styled, size: points)
    }
    return font
  }

  private static func family(_ face: NessieEmailFace, page: NessieEmailPage?) -> String? {
    switch face {
    case .serif: return "Georgia"
    case .mono: return "Menlo"
    case .body, .heading:
      guard let font = face == .heading ? page?.headingFont : page?.bodyFont else { return nil }
      if !UIFont.fontNames(forFamilyName: font.family).isEmpty { return font.family }
      switch font.category {
      case "serif": return "Georgia"
      case "monospace": return "Menlo"
      case "handwriting": return "SnellRoundhand"
      default: return "Helvetica"
      }
    }
  }
}

private struct EmailDrawingKey: EnvironmentKey {
  static var defaultValue: EmailDrawing { EmailDrawing() }
}

extension EnvironmentValues {
  var emailDrawing: EmailDrawing {
    get { self[EmailDrawingKey.self] }
    set { self[EmailDrawingKey.self] = newValue }
  }
}

func emailColor(_ css: String?) -> Color { css.flatMap(NessieColor.css) ?? .clear }

extension NessieEmailAlign {
  var horizontal: HorizontalAlignment { self == .center ? .center : self == .right ? .trailing : .leading }
  var alignment: Alignment { self == .center ? .center : self == .right ? .trailing : .leading }
  var text: TextAlignment { self == .center ? .center : self == .right ? .trailing : .leading }
}

extension NessieEmailValign {
  var alignment: Alignment { self == .middle ? .center : self == .bottom ? .bottom : .top }
  /// How much of the spare height goes above.
  var share: CGFloat { self == .middle ? 0.5 : self == .bottom ? 1 : 0 }
}

/// A picture, or a rule, as a share of the room it is in.
struct EmailShare: Layout {
  var share: Double
  var length: CGFloat?
  var most: CGFloat?

  private func width(_ proposal: ProposedViewSize) -> CGFloat {
    let room = proposal.width ?? 0
    return min(length ?? min(room * share, most ?? .infinity), room)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = width(proposal)
    let height = subviews.map { $0.sizeThatFits(ProposedViewSize(width: width, height: nil)).height }.max() ?? 0
    return CGSize(width: width, height: height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for view in subviews { view.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size)) }
  }
}

/// The cells of a row side by side, one under another, or two across. The first half of the subviews are what
/// the cells hold and the second half their faces, which are as tall as the tallest beside them.
struct EmailRowLayout: Layout {
  var row: NessieEmailRow
  var phone: Bool
  var scale: CGFloat

  private struct Cell { var content: CGRect; var face: CGRect }
  private var mode: NessieEmailRow.Phone { phone ? row.phone : .keep }

  private func cells(_ proposal: ProposedViewSize, _ subviews: Subviews) -> (size: CGSize, cells: [Cell]) {
    let count = row.cells.count
    let content = Array(subviews.prefix(count))
    let ideal = zip(row.cells, content).map { cell, view in
      cell.width == .hug ? view.sizeThatFits(.unspecified).width : 0
    }
    let sizes = row.cells.map { cell in
      (width: cell.width, size: cell.width == .fixed ? CGFloat(cell.size) * scale : CGFloat(cell.size))
    }
    let natural = zip(sizes, ideal).reduce(CGFloat(0)) { $0 + ($1.0.width == .fixed ? $1.0.size : $1.1) }
    let room = row.hug ? min(proposal.width ?? natural, natural) : proposal.width ?? natural
    let height = { (index: Int, width: CGFloat) in
      content[index].sizeThatFits(ProposedViewSize(width: width, height: nil)).height
    }
    switch mode {
    case .stack:
      var y: CGFloat = 0
      let cells = content.indices.map { index -> Cell in
        if index > 0 { y += CGFloat(row.stackGap) * scale }
        let frame = CGRect(x: 0, y: y, width: room, height: height(index, room))
        y = frame.maxY
        return Cell(content: frame, face: frame)
      }
      return (CGSize(width: room, height: y), cells)
    case .pair:
      return lines(content.count, across: 2) { index in
        Measured(x: CGFloat(index % 2) * room / 2, width: room / 2, height: height(index, room / 2))
      }.sized(room)
    case .keep:
      let gap = CGFloat(row.gapShare) * room
      let widths = emailCellWidths(sizes, ideal: ideal, total: room, gap: gap)
      var x: CGFloat = 0
      var starts: [CGFloat] = []
      for width in widths { starts.append(x); x += width + gap }
      let flipped = row.flip && !phone
      return lines(content.count, across: max(1, count)) { index in
        let start = flipped ? room - starts[index] - widths[index] : starts[index]
        return Measured(x: start, width: widths[index], height: height(index, widths[index]))
      }.sized(room)
    }
  }

  private struct Measured { var x, width, height: CGFloat }
  private struct Lines {
    var cells: [Cell]
    var height: CGFloat
    func sized(_ width: CGFloat) -> (size: CGSize, cells: [Cell]) { (CGSize(width: width, height: height), cells) }
  }

  /// Lines of cells, each as tall as its tallest, every cell's contents at the height its row asks for.
  private func lines(_ count: Int, across: Int, measure: (Int) -> Measured) -> Lines {
    var y: CGFloat = 0
    var cells: [Cell] = []
    for first in stride(from: 0, to: count, by: across) {
      let measured = (first..<min(count, first + across)).map { ($0, measure($0)) }
      let tallest = measured.map(\.1.height).max() ?? 0
      for (index, cell) in measured {
        let spare = (tallest - cell.height) * row.cells[index].frame.valign.share
        cells.append(Cell(
          content: CGRect(x: cell.x, y: y + spare, width: cell.width, height: cell.height),
          face: CGRect(x: cell.x, y: y, width: cell.width, height: tallest)))
      }
      y += tallest
    }
    return Lines(cells: cells, height: y)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    cells(proposal, subviews).size
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    // An email runs left to right whatever the reader's own language does.
    let laid = cells(ProposedViewSize(width: bounds.width, height: nil), subviews).cells
    for (index, cell) in laid.enumerated() {
      for (view, frame) in [(subviews[index], cell.content), (subviews[index + laid.count], cell.face)] {
        view.place(
          at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
          proposal: ProposedViewSize(frame.size))
      }
    }
  }
}

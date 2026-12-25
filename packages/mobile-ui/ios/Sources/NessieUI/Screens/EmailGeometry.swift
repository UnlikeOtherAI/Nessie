import CoreGraphics

/// The sums behind `NessieEmailCanvas`, kept apart from the views so they are tested on their own.

/// How much smaller the email is drawn to fit; never larger than it is sent.
func emailScale(available: CGFloat, width: CGFloat) -> CGFloat {
  guard available > 0, width > 0 else { return 1 }
  return min(1, available / width)
}

struct EmailRowSpace: Equatable {
  var top: Double
  var bottom: Double
  var side: Double
}

/// The space round each block of the card. A wide one meets its neighbours and the card's edges; any other keeps
/// the card's padding at the sides, the gap under the block before it, and the padding where a wide one follows.
func emailRowSpaces(wide: [Bool], padding: Double, gap: Double) -> [EmailRowSpace] {
  wide.indices.map { index in
    if wide[index] { return EmailRowSpace(top: 0, bottom: 0, side: 0) }
    let first = index == 0 || wide[index - 1]
    let last = index == wide.count - 1 || wide[index + 1]
    return EmailRowSpace(top: first ? padding : gap, bottom: last ? padding : 0, side: padding)
  }
}

/// Each cell's width in a row `total` wide with `gap` between cells. `ideal` is what a hugging cell would like.
func emailCellWidths(
  _ cells: [(width: NessieEmailCell.Width, size: CGFloat)], ideal: [CGFloat], total: CGFloat, gap: CGFloat
) -> [CGFloat] {
  let gaps = gap * CGFloat(max(0, cells.count - 1))
  let taken = cells.reduce(CGFloat(0)) { sum, cell in
    sum + (cell.width == .fixed ? cell.size : cell.width == .share ? cell.size * total : 0)
  }
  var left = max(0, total - gaps - taken)
  var widths = cells.indices.map { index -> CGFloat in
    switch cells[index].width {
    case .fixed: return cells[index].size
    case .share: return cells[index].size * total
    case .fill: return 0
    case .hug:
      let width = min(ideal[index], left)
      left -= width
      return width
    }
  }
  let filling = cells.indices.filter { cells[$0].width == .fill }
  for index in filling { widths[index] = left / CGFloat(filling.count) }
  return widths
}

/// A place on the canvas and the blocks in it, as they are laid out.
struct EmailSlotFrame: Equatable {
  var id: String
  var refuses: [String]
  /// The blocks this place is inside of, so none of them can be dropped into itself.
  var inside: [String]
  var frame: CGRect = .zero
  var blocks: [CGRect] = []
}

/// Where a dragged block would land: the innermost place under the finger that takes it, before the first block
/// whose middle is below the finger.
func emailDropPlace(_ point: CGPoint, block: String, type: String, slots: [EmailSlotFrame]) -> NessieEmailPlace? {
  let open = slots.filter { !$0.refuses.contains(type) && !$0.inside.contains(block) }
  let under = open.filter { $0.frame.contains(point) }
  // The place nested deepest is the one a person points at; outside them all it is the email's own.
  guard let slot = under.max(by: { $0.inside.count < $1.inside.count })
    ?? open.first(where: { $0.id == NessieEmailPlace.root }) else { return nil }
  return NessieEmailPlace(slot: slot.id, index: slot.blocks.filter { $0.midY < point.y }.count)
}

extension NessieEmailBlock {
  /// The first words in it, so a screen reader tells blocks of one kind apart.
  var words: String {
    func read(_ nodes: [NessieEmailNode]) -> [String] {
      nodes.flatMap { node -> [String] in
        switch node {
        case .text(let text): return text.paragraphs.map(\.words)
        case .button(let button): return [button.label]
        case .picture(let picture): return [picture.alt]
        case .box(let box): return read(box.frame.nodes)
        case .row(let row): return row.cells.flatMap { read($0.frame.nodes) }
        case .rule, .space, .slot: return []
        }
      }
    }
    return read(nodes).map { $0.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
      .filter { !$0.isEmpty }.joined(separator: ", ")
  }

  /// Whether this block or one it holds has the id.
  func holds(_ block: String?) -> Bool {
    guard let block else { return false }
    return id == block || slots.contains { $0.blocks.contains { $0.holds(block) } }
  }

  var slots: [NessieEmailSlot] {
    func find(_ nodes: [NessieEmailNode]) -> [NessieEmailSlot] {
      nodes.flatMap { node -> [NessieEmailSlot] in
        switch node {
        case .slot(let slot): return [slot]
        case .box(let box): return find(box.frame.nodes)
        case .row(let row): return row.cells.flatMap { find($0.frame.nodes) }
        default: return []
        }
      }
    }
    return find(nodes)
  }
}

/// Words being typed, and those already told to the host. The host draws the email again a moment later, by when
/// more may have been typed: hearing its own words back changes nothing, any others replace what is here.
struct EmailTyping: Equatable {
  var words: String
  var told: [String] = []

  func typed(_ next: String) -> EmailTyping { EmailTyping(words: next, told: told + [next]) }

  func heard(_ text: String) -> EmailTyping {
    if text == words { return EmailTyping(words: words) }
    guard let heard = told.lastIndex(of: text) else { return EmailTyping(words: text) }
    return EmailTyping(words: words, told: Array(told.suffix(from: heard + 1)))
  }
}

import Foundation
#if canImport(NessieUI)
import NessieUI
#endif

/// A bounded replace may stop early even when every attempted cell was accepted.
struct DocsSheetReplacement {
  let applied: Int
  let refused: [String]
  let truncated: Bool

  func message(_ text: (String, [String: String]) -> String) -> String {
    var fields = ["replaced": String(applied)]
    if !refused.isEmpty {
      fields["refused"] = String(refused.count)
      fields["details"] = refused.prefix(3).joined(separator: ", ")
    }
    let summary = text(refused.isEmpty ? "find.replaced" : "find.replacedSome", fields)
    return truncated ? summary + " " + text("find.remainingMatches", [:]) : summary
  }
}

/// How cells are asked to look. What is nil stays as it is. The same rules live in docs/DocsSheetWrites.kt.
struct DocsSheetStyle: Equatable {
  var bold: Bool?
  var italic: Bool?
  var underline: Bool?
  var strike: Bool?
  /// `#rrggbb`, or empty to go back to the ordinary colour.
  var fontColor: String?
  var background: String?
  var fontSize: Double?
  var hAlign: String?
  var vAlign: String?
  var wrap: Bool?
  var numberFormat: String?
  var borders: DocsSheetBorders?

  var json: [String: Any] {
    var found: [String: Any] = [:]
    found["bold"] = bold
    found["italic"] = italic
    found["underline"] = underline
    found["strike"] = strike
    if let fontColor { found["fontColor"] = Self.color(fontColor) }
    if let background { found["background"] = Self.color(background) }
    if let fontSize { found["fontSize"] = Int(fontSize) }
    found["hAlign"] = hAlign
    found["vAlign"] = vAlign
    found["wrap"] = wrap
    found["numberFormat"] = numberFormat
    if let borders {
      found["borders"] = ["edges": borders.edges, "style": borders.style, "color": borders.color]
    }
    return found
  }

  private static func color(_ hex: String) -> Any {
    if hex.isEmpty { return NSNull() }
    return hex
  }

  /// This look with another laid over it.
  func with(_ over: DocsSheetStyle) -> DocsSheetStyle {
    DocsSheetStyle(
      bold: over.bold ?? bold, italic: over.italic ?? italic, underline: over.underline ?? underline,
      strike: over.strike ?? strike, fontColor: over.fontColor ?? fontColor,
      background: over.background ?? background, fontSize: over.fontSize ?? fontSize,
      hAlign: over.hAlign ?? hAlign, vAlign: over.vAlign ?? vAlign, wrap: over.wrap ?? wrap,
      numberFormat: over.numberFormat ?? numberFormat, borders: over.borders ?? borders)
  }
}

struct DocsSheetBorders: Equatable {
  /// all, outer, inner, top, right, bottom, left or none.
  var edges: String
  /// thin, medium, thick, double or dotted.
  var style = "thin"
  var color = "#000000"
}

/// What a change looks like here until the server has calculated it.
enum DocsSheetPreview: Equatable {
  case typed([NessieSheetCell: String])
  case styled(NessieSheetRange, DocsSheetStyle)
  /// contents, formatting or all.
  case cleared(NessieSheetRange, String)
}

/// What the changes on their way do to one cell.
struct DocsSheetOverlay: Equatable {
  var text: String?
  var style: DocsSheetStyle?
  /// The look it had is taken away first.
  var isPlain = false
}

/// One change on its way to the server. Its id is made once and kept, so a repeat is answered, never applied
/// twice.
struct DocsSheetWrite: Identifiable {
  enum Kind {
    case edit([[String: Any]])
    case undo
    case redo
  }

  let id: String
  let kind: Kind
  let sheet: Int
  /// The state the person was looking at, and their own changes they were already looking at on top of it.
  let base: Int
  let own: [String]
  var preview: DocsSheetPreview?
  /// It moves rows, columns or sheets, so nothing else is written until it has landed and been read back.
  var moves = false
  /// Left the device at least once: the server may have it even if no answer came.
  var tried = false
}

/// The changes a person made, in order, and what the server has to know about the state they were made in.
struct DocsSheetQueue {
  private(set) var waiting: [DocsSheetWrite] = []
  /// The last state read whole, and this person's changes that landed after it.
  private(set) var base = 0
  private(set) var landed: [String] = []
  /// Every change made here, to know one's own among the live ones.
  private(set) var made: Set<String> = []

  var isEmpty: Bool { waiting.isEmpty }
  var isMoving: Bool { waiting.contains(where: \.moves) }
  /// Only steps back and forward are on their way, and another one can follow them.
  var isStepping: Bool {
    waiting.allSatisfy {
      if case .edit = $0.kind { return false }
      return true
    }
  }
  var first: DocsSheetWrite? { waiting.first }

  @discardableResult mutating func add(
    _ kind: DocsSheetWrite.Kind, sheet: Int, preview: DocsSheetPreview? = nil, moves: Bool = false,
    id: String = UUID().uuidString.lowercased()
  ) -> String {
    waiting.append(DocsSheetWrite(
      id: id, kind: kind, sheet: sheet, base: base, own: landed + waiting.map(\.id), preview: preview, moves: moves))
    made.insert(id)
    return id
  }

  mutating func sending() {
    if !waiting.isEmpty { waiting[0].tried = true }
  }

  /// The server has it. With nobody else's change in between, what the person sees is the new state.
  /// False when somebody else wrote as well: their change still has to be read.
  mutating func land(_ id: String, seq: Int?) -> Bool {
    guard let seq else { return true }
    guard seq == base + landed.count + 1 else {
      landed.append(id)
      return false
    }
    base = seq
    landed = []
    return true
  }

  mutating func remove(_ id: String) {
    waiting.removeAll { $0.id == id }
  }

  /// Everything on the screen has been read again, and none of it is older than `seq`.
  mutating func read(upTo seq: Int) {
    guard seq > base else { return }
    base = seq
    landed = []
  }

  /// Takes back the newest change if it never left the device.
  mutating func takeBack() -> Bool {
    guard let last = waiting.last, !last.tried else { return false }
    waiting.removeLast()
    return true
  }

  mutating func clear() { waiting = [] }

  /// A cell as it will be once everything on its way has landed. Nil says nothing on its way touches it.
  func preview(of cell: NessieSheetCell, sheet: Int) -> DocsSheetOverlay? {
    var over = DocsSheetOverlay()
    var touched = false
    for write in waiting where write.sheet == sheet {
      switch write.preview {
      case .typed(let cells):
        guard let typed = cells[cell] else { continue }
        over.text = typed
      case .styled(let range, let style):
        guard range.contains(cell) else { continue }
        over.style = (over.style ?? DocsSheetStyle()).with(style)
      case .cleared(let range, let what):
        guard range.contains(cell) else { continue }
        if what != "formatting" { over.text = "" }
        if what != "contents" {
          over.isPlain = true
          over.style = nil
        }
      case nil: continue
      }
      touched = true
    }
    return touched ? over : nil
  }
}

/// What a person is typing into a cell. While they write a formula, a tap on the sheet puts the name of the
/// cell into it instead of leaving it.
struct DocsSheetDraft: Equatable {
  var isEditing = false
  var cell = NessieSheetCell(row: 1, column: 1)
  var text = ""
  /// The cells whose name was put in last, while they can still be changed by another tap or by the handles.
  private(set) var picked: NessieSheetRange?
  private var before = ""

  mutating func begin(_ cell: NessieSheetCell, text: String) {
    self = DocsSheetDraft()
    isEditing = true
    self.cell = cell
    self.text = text
  }

  mutating func pick(_ range: NessieSheetRange) -> Bool {
    guard isEditing else { return false }
    if let picked, text == before + picked.name {
      text = before + range.name
    } else if DocsSheetRules.takesReference(text) {
      before = text
      text += range.name
    } else {
      return false
    }
    picked = range
    return true
  }
}

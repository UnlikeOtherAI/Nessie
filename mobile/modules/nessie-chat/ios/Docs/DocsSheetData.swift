import NessieUI
import SwiftUI

/// One sheet of a workbook, as its tab names it.
struct DocsSheetTab: Identifiable, Equatable {
  let index: Int
  let name: String
  let hidden: Bool
  /// `#rrggbb`, or empty.
  let color: String
  var id: Int { index }
}

/// How one sheet is laid out, and what this person may do in it. The same reading lives in docs/DocsSheetData.kt.
struct DocsSheetLayout {
  let headSeq: Int
  let canWrite: Bool
  let canUndo: Bool
  let canRedo: Bool
  let tabs: [DocsSheetTab]
  let sheet: Int
  let usedRows: Int
  let usedColumns: Int
  let frozenRows: Int
  let frozenColumns: Int
  let rowSize: Double
  let columnSize: Double
  let fontSize: Double
  private(set) var rowSizes: [NessieSheetAxis.Run]
  private(set) var columnSizes: [NessieSheetAxis.Run]

  init(_ value: ChatValue) {
    headSeq = value["headSeq"].count
    canWrite = value["canWrite"].yes
    canUndo = value["canUndo"].yes
    canRedo = value["canRedo"].yes
    tabs = value["sheets"].items.map {
      DocsSheetTab(
        index: $0["index"].count, name: $0["name"].text, hidden: $0["hidden"].yes, color: $0["color"].text)
    }
    sheet = value["sheet"].count
    usedRows = value["extent"]["rows"].count
    usedColumns = value["extent"]["columns"].count
    frozenRows = value["frozen"]["rows"].count
    frozenColumns = value["frozen"]["columns"].count
    rowSize = value["defaultSize"]["row"].size ?? 24
    columnSize = value["defaultSize"]["column"].size ?? 100
    fontSize = value["defaultFontSize"].size ?? 13
    rowSizes = Self.runs(value["rowSizes"])
    columnSizes = Self.runs(value["columnSizes"])
  }

  var tab: DocsSheetTab? { tabs.first { $0.index == sheet } }

  /// A size a person has just set, shown before the server has said it.
  mutating func resize(_ axis: DocsSheetSession.Axis, _ range: ClosedRange<Int>, to size: Double) {
    let sizes = axis == .rows ? rowSizes : columnSizes
    let others = sizes.flatMap { run in
      [
        NessieSheetAxis.Run(start: run.start, end: min(run.end, range.lowerBound - 1), size: run.size),
        NessieSheetAxis.Run(start: max(run.start, range.upperBound + 1), end: run.end, size: run.size)
      ]
    }.filter { $0.start <= $0.end }
    let next = others + [NessieSheetAxis.Run(start: range.lowerBound, end: range.upperBound, size: CGFloat(size))]
    if axis == .rows { rowSizes = next } else { columnSizes = next }
  }

  private static func runs(_ value: ChatValue) -> [NessieSheetAxis.Run] {
    value.items.map {
      NessieSheetAxis.Run(start: $0["start"].count, end: $0["end"].count, size: CGFloat($0["size"].size ?? 0))
    }
  }
}

extension ChatValue {
  /// A number with its fraction.
  fileprivate var size: Double? {
    if case .number(let number) = self { return number }
    return nil
  }
}

/// One look of the cells in a window: what it asks for, and what the grid draws.
struct DocsSheetLook: Equatable {
  var style = DocsSheetStyle()
  var top: NessieSheetEdge?
  var right: NessieSheetEdge?
  var bottom: NessieSheetEdge?
  var left: NessieSheetEdge?

  init() {}

  init(_ value: ChatValue) {
    style.bold = value["bold"].yes ? true : nil
    style.italic = value["italic"].yes ? true : nil
    style.underline = value["underline"].yes ? true : nil
    style.strike = value["strike"].yes ? true : nil
    style.fontSize = value["fontSize"].size
    style.fontColor = value["fontColor"].word
    style.background = value["background"].word
    style.hAlign = value["hAlign"].word
    style.vAlign = value["vAlign"].word
    style.wrap = value["wrap"].yes ? true : nil
    style.numberFormat = value["numberFormat"].word
    top = Self.edge(value["borders"]["top"])
    right = Self.edge(value["borders"]["right"])
    bottom = Self.edge(value["borders"]["bottom"])
    left = Self.edge(value["borders"]["left"])
  }

  private static func edge(_ value: ChatValue) -> NessieSheetEdge? {
    guard let name = value["style"].word else { return nil }
    let color = value["color"].word.flatMap(DocsSheetInk.init(hex:))
    // The engine knows a few dashed kinds the grid draws as its dotted one.
    let style = NessieSheetEdge.Style(rawValue: name) ?? (name.contains("medium") ? .medium : .dotted)
    // Black is the engine's own word for an ordinary line, and it would not be seen on a dark screen.
    return NessieSheetEdge(style, color: color.flatMap { $0.isBlack ? nil : $0.color })
  }

  private static let sides: [String: NessieSheetLook.Side] = [
    "left": .leading, "center": .center, "right": .trailing
  ]
  private static let levels: [String: NessieSheetLook.Level] = ["top": .top, "center": .middle]

  /// What the grid draws. `fontSize` is the ordinary size of the sheet.
  func drawn(fontSize: Double) -> NessieSheetLook {
    var look = NessieSheetLook()
    look.bold = style.bold ?? false
    look.italic = style.italic ?? false
    look.underline = style.underline ?? false
    look.strike = style.strike ?? false
    look.wraps = style.wrap ?? false
    if let size = style.fontSize, fontSize > 0 { look.textScale = CGFloat(size / fontSize) }
    let fill = style.background.flatMap(DocsSheetInk.init(hex:))
    look.fill = fill?.color
    if let ink = style.fontColor.flatMap(DocsSheetInk.init(hex:)) {
      look.ink = ink.color
    } else if let fill {
      // The colour of a cell is the sheet's, not the theme's, so the text on it cannot follow the theme either.
      look.ink = fill.isLight ? .black : .white
    }
    look.side = Self.sides[style.hAlign ?? ""]
    look.level = Self.levels[style.vAlign ?? ""] ?? .bottom
    look.top = top
    look.right = right
    look.bottom = bottom
    look.left = left
    return look
  }
}

extension ChatValue {
  fileprivate var word: String? { text.isEmpty ? nil : text }
}

/// A colour a workbook holds.
struct DocsSheetInk {
  let red: Double
  let green: Double
  let blue: Double

  init?(hex: String) {
    guard let valid = TicketColour.normalised(hex), let value = UInt32(valid.dropFirst(), radix: 16) else { return nil }
    red = Double((value >> 16) & 0xff) / 255
    green = Double((value >> 8) & 0xff) / 255
    blue = Double(value & 0xff) / 255
  }

  var color: Color { Color(.sRGB, red: red, green: green, blue: blue) }
  var isLight: Bool { 0.299 * red + 0.587 * green + 0.114 * blue > 0.55 }
  var isBlack: Bool { red + green + blue == 0 }
}

/// One cell as the server calculated it.
struct DocsSheetCell: Equatable {
  /// What the grid shows, made once: the grid asks for it every time it draws.
  let shown: NessieSheetValue
  /// What is in it: a formula, or a number before its format.
  let content: String
  let look: DocsSheetLook

  var text: String { shown.text }
}

/// A block of cells as it was read: only the ones that hold something, or look like something, are in it.
struct DocsSheetWindow {
  let headSeq: Int
  let sheet: Int
  let range: NessieSheetRange
  let cells: [NessieSheetCell: DocsSheetCell]

  /// `fontSize` is the ordinary size of the sheet, against which the size of a cell is drawn.
  init?(_ value: ChatValue, fontSize: Double) {
    guard case .object = value else { return nil }
    headSeq = value["headSeq"].count
    sheet = value["sheet"].count
    range = NessieSheetRange(value["range"]) ?? NessieSheetRange(NessieSheetCell(row: 1, column: 1))
    let looks = value["looks"].items.map(DocsSheetLook.init)
    let drawn = looks.map { $0.drawn(fontSize: fontSize) }
    var found: [NessieSheetCell: DocsSheetCell] = [:]
    for item in value["cells"].items {
      let text = item["value"].text
      let content = item["content"].word ?? text
      var look = DocsSheetLook()
      var shown = NessieSheetValue(
        text, kind: NessieSheetValue.Kind(rawValue: item["type"].text) ?? .text,
        formula: content.hasPrefix("=") ? content : nil)
      if case .number(let place) = item["look"], looks.indices.contains(Int(place)) {
        look = looks[Int(place)]
        shown.look = drawn[Int(place)]
      }
      found[NessieSheetCell(row: item["row"].count, column: item["column"].count)] =
        DocsSheetCell(shown: shown, content: content, look: look)
    }
    cells = found
  }
}

extension NessieSheetRange {
  init?(_ value: ChatValue) {
    let (top, left) = (value["r0"].count, value["c0"].count)
    guard min(top, left) >= 1 else { return nil }
    self.init(top: top, left: left, bottom: value["r1"].count, right: value["c1"].count)
  }
}

/// The addresses of one page's spreadsheet.
struct DocsSheetPath {
  let base: String

  init(_ pageID: String) { base = "/api/v1/knowledge/pages/" + ClientsLink.segment(pageID) + "/spreadsheet/" }

  func layout(sheet: Int?) -> String {
    docsQuery(base + "layout", sheet.map { ["sheet": String($0)] } ?? [:])
  }

  func window(sheet: Int, range: NessieSheetRange) -> String {
    docsQuery(base + "window", ["sheet": String(sheet), "a1": range.name])
  }

  func values(sheet: Int, range: NessieSheetRange) -> String {
    docsQuery(base + "column-values", ["sheet": String(sheet), "a1": range.name])
  }

  func filter(sheet: Int) -> String { base + "filters/" + String(sheet) }
}

import CoreGraphics
import Foundation

/// A page somebody else designed (a wireframe, an HTML file) as boxes that already know their colours and measures.
/// `src/containers/drawnPage.ts` describes the shape; this half reads it as JSON.
public struct NessieDrawnDocument: Decodable, Equatable, Sendable {
  let page: DrawnPage

  /// Reads a page that is a part of a larger answer.
  public init(from decoder: Decoder) throws { page = try DrawnPage(from: decoder) }

  /// Nil when the words are not such a page. Read a long one away from the main thread.
  public init?(json: String) {
    guard let page = try? JSONDecoder().decode(DrawnPage.self, from: Data(json.utf8)) else { return nil }
    self.page = page
  }

  init(_ page: DrawnPage) { self.page = page }

  /// The width the page was designed for, or nil for one that takes the width it gets.
  public var width: CGFloat? { page.width }
  /// The names of the pictures the page shows. The host reads them and hands them over.
  public var pictures: [String] {
    var keys: [String] = []
    func look(_ box: DrawnBox) {
      if let key = box.picture?.key, !keys.contains(key) { keys.append(key) }
      box.children?.forEach(look)
    }
    look(page.root)
    page.layers?.forEach { look($0.box) }
    return keys
  }
}

struct DrawnPage: Decodable, Equatable, Sendable {
  var width: CGFloat?
  var window: CGFloat?
  var fill: String?
  var root = DrawnBox()
  var layers: [DrawnLayer]?
}

struct DrawnLayer: Decodable, Equatable, Sendable {
  var box: DrawnBox
  var beside: String?
  var side: DrawnSide?
}

enum DrawnSide: String, Decodable, Sendable { case top, right, bottom, left, center }

/// Fixed, a part of the space around the box, or the least or most of several.
indirect enum DrawnLength: Decodable, Equatable, Sendable {
  case fixed(CGFloat)
  case part(CGFloat, plus: CGFloat)
  case least([DrawnLength])
  case most([DrawnLength])

  private enum Key: String, CodingKey { case part, plus, least, most }

  init(from decoder: Decoder) throws {
    if let number = try? decoder.singleValueContainer().decode(CGFloat.self) {
      self = .fixed(number)
      return
    }
    let values = try decoder.container(keyedBy: Key.self)
    if let part = try values.decodeIfPresent(CGFloat.self, forKey: .part) {
      self = .part(part, plus: try values.decodeIfPresent(CGFloat.self, forKey: .plus) ?? 0)
    } else if let least = try values.decodeIfPresent([DrawnLength].self, forKey: .least) {
      self = .least(least)
    } else {
      self = .most(try values.decode([DrawnLength].self, forKey: .most))
    }
  }

  /// Nil when it is a part of something nobody knows yet.
  func value(of whole: CGFloat?) -> CGFloat? {
    switch self {
    case .fixed(let number): return number
    case .part(let part, let plus): return whole.map { $0 * part + plus }
    case .least(let lengths): return lengths.compactMap { $0.value(of: whole) }.min()
    case .most(let lengths): return lengths.compactMap { $0.value(of: whole) }.max()
    }
  }
}

struct DrawnEdge: Decodable, Equatable, Sendable {
  var width: CGFloat
  var color: String
  var dashed: Bool?
  var offset: CGFloat?
}

struct DrawnRun: Decodable, Equatable, Sendable {
  enum Family: String, Decodable, Sendable { case mono, serif }

  var text: String
  var size: CGFloat
  var color: String
  var weight: CGFloat?
  var family: Family?
  var italic: Bool?
  var underline: Bool?
  var strike: Bool?
  var fill: String?
  var spacing: CGFloat?
  var rise: CGFloat?
  var action: String?
}

struct DrawnPicture: Decodable, Equatable, Sendable {
  enum Fit: String, Decodable, Sendable { case cover, contain, fill }

  var key: String
  var fit: Fit?
  var width: CGFloat?
  var height: CGFloat?
}

struct DrawnVector: Decodable, Equatable, Sendable {
  var svg: String
  var stretch: Bool?
}

/// One column: fixed, a share of what is left, or as wide as what it holds.
struct DrawnTrack: Decodable, Equatable, Sendable {
  var size: DrawnLength?
  var share: CGFloat?
  var least: DrawnLength?
}

struct DrawnColumns: Decodable, Equatable, Sendable {
  var least: DrawnLength
  var keep: Bool?
}

struct DrawnBlend: Decodable, Equatable, Sendable {
  struct Stop: Decodable, Equatable, Sendable {
    var color: String
    var offset: CGFloat
  }

  var angle: CGFloat
  var stops: [Stop]
}

struct DrawnShadow: Decodable, Equatable, Sendable {
  var x, y, blur, spread: CGFloat
  var color: String
}

enum DrawnFlow: String, Decodable, Sendable { case block, row, column, grid, line }
enum DrawnWords: String, Decodable, Sendable { case start, center, end }
enum DrawnAlign: String, Decodable, Sendable { case start, center, end, stretch, baseline }
enum DrawnJustify: String, Decodable, Sendable { case start, center, end, between, around, evenly }
enum DrawnRole: String, Decodable, Sendable { case link, button, field, heading, image }

struct DrawnBox: Decodable, Equatable, Sendable {
  var id: String?
  var layout: DrawnFlow?
  var children: [DrawnBox]?
  var runs: [DrawnRun]?
  var line: CGFloat?
  var words: DrawnWords?
  var single: Bool?
  var cut: Bool?
  var picture: DrawnPicture?
  var drawing: DrawnVector?

  var width: DrawnLength?
  var height: DrawnLength?
  var minWidth: DrawnLength?
  var minHeight: DrawnLength?
  var maxWidth: DrawnLength?
  var maxHeight: DrawnLength?
  var fit: Bool?
  var inner: Bool?
  var ratio: CGFloat?
  var margin: [DrawnLength?]?
  var padding: [DrawnLength]?

  var edges: [DrawnEdge?]?
  var corners: [DrawnLength]?
  var fill: String?
  var blends: [DrawnBlend]?
  var shadows: [DrawnShadow]?
  var outline: DrawnEdge?
  var opacity: CGFloat?
  var clips: Bool?

  var gaps: [CGFloat]?
  var justify: DrawnJustify?
  var align: DrawnAlign?
  var wrap: Bool?
  var reversed: Bool?
  var tracks: [DrawnTrack]?
  var columns: DrawnColumns?
  var rowHeights: [CGFloat]?
  var table: Bool?

  var grow: CGFloat?
  var shrink: CGFloat?
  var basis: DrawnLength?
  var stand: DrawnAlign?
  var column: Int?
  var span: Int?
  var row: Int?
  var rows: Int?
  var breaks: Bool?
  var place: [DrawnLength?]?
  var holds: Bool?
  var depth: Int?
  var shift: [DrawnLength]?
  var turn: CGFloat?

  var action: String?
  var role: DrawnRole?
  var level: Int?
  var label: String?
  var silent: Bool?

  /// What a screen reader says for the box and everything in it.
  var spoken: String {
    if silent == true { return "" }
    if let label, !label.isEmpty { return label }
    if let runs { return runs.map(\.text).joined().trimmingCharacters(in: .whitespacesAndNewlines) }
    return (children ?? []).map(\.spoken).filter { !$0.isEmpty }.joined(separator: " ")
  }
}

/// Room taken on the four sides of a box.
struct DrawnInsets: Equatable {
  var top: CGFloat = 0
  var right: CGFloat = 0
  var bottom: CGFloat = 0
  var left: CGFloat = 0

  var across: CGFloat { left + right }
  var down: CGFloat { top + bottom }

  init() {}

  init(_ sides: [DrawnLength?]?, of whole: CGFloat?) {
    guard let sides, sides.count == 4 else { return }
    let values = sides.map { $0?.value(of: whole ?? 0) ?? 0 }
    top = values[0]
    right = values[1]
    bottom = values[2]
    left = values[3]
  }
}

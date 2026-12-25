import Foundation

/// An email as the canvas draws it: words, pictures, boxes and rows, every colour (CSS) and size (the email's own
/// pixels) already decided by the host. The model decodes from JSON with these names.
public struct NessieEmailPage: Decodable, Equatable, Sendable {
  public var background: String
  public var blocks: [NessieEmailBlock]
  public var bodyFont: NessieEmailFont
  public var cardColor: String
  public var cardPadding: Double
  public var cardPaddingPhone: Double
  public var cardRadius: Double
  /// The words under the card, which nobody edits here.
  public var footer: NessieEmailText
  public var footerPaddingX: Double
  /// The space between one block and the next.
  public var gap: Double
  public var headingFont: NessieEmailFont
  public var marginX: Double
  public var marginY: Double
  public var phoneWidth: Double
  public var width: Double

  /// The name of every picture it draws, each once and in order: what the host fetches for it.
  public var sources: [String] {
    var seen = Set<String>()
    return blocks.flatMap { $0.nodes.flatMap(\.sources) }.filter { seen.insert($0).inserted }
  }
}

/// A family, and the kind of face that stands in where the device does not have it.
public struct NessieEmailFont: Decodable, Equatable, Sendable {
  public var category: String
  public var family: String

  public init(family: String, category: String) {
    self.family = family
    self.category = category
  }
}

/// One thing a person can select. `isWide` reaches from edge to edge; no nodes means it takes no room when sent.
public struct NessieEmailBlock: Decodable, Equatable, Identifiable, Sendable {
  public var id: String
  public var type: String
  public var isWide: Bool
  public var nodes: [NessieEmailNode]

  enum CodingKeys: String, CodingKey { case id, type, nodes, isWide = "wide" }

  public init(id: String, type: String, isWide: Bool = false, nodes: [NessieEmailNode]) {
    self.id = id
    self.type = type
    self.isWide = isWide
    self.nodes = nodes
  }
}

public enum NessieEmailAlign: String, Decodable, Sendable { case left, center, right }
public enum NessieEmailValign: String, Decodable, Sendable { case top, middle, bottom }

public indirect enum NessieEmailNode: Decodable, Equatable, Sendable {
  case text(NessieEmailText)
  case picture(NessieEmailPicture)
  case button(NessieEmailButton)
  case rule(NessieEmailRule)
  case space(Double)
  case box(NessieEmailBox)
  case row(NessieEmailRow)
  case slot(NessieEmailSlot)

  private enum CodingKeys: String, CodingKey { case kind, height }

  public init(from decoder: any Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    let kind = try values.decode(String.self, forKey: .kind)
    switch kind {
    case "text": self = .text(try NessieEmailText(from: decoder))
    case "picture": self = .picture(try NessieEmailPicture(from: decoder))
    case "button": self = .button(try NessieEmailButton(from: decoder))
    case "rule": self = .rule(try NessieEmailRule(from: decoder))
    case "space": self = .space(try values.decode(Double.self, forKey: .height))
    case "box": self = .box(try NessieEmailBox(from: decoder))
    case "row": self = .row(try NessieEmailRow(from: decoder))
    case "slot": self = .slot(try NessieEmailSlot(from: decoder))
    default: throw DecodingError.dataCorruptedError(forKey: .kind, in: values, debugDescription: "Unknown node " + kind)
    }
  }

  fileprivate var sources: [String] {
    switch self {
    case .text, .button, .rule, .space: return []
    case .picture(let picture): return [picture.source].compactMap { $0 }
    case .box(let box): return box.frame.sources
    case .row(let row): return row.cells.flatMap(\.frame.sources)
    case .slot(let slot): return slot.blocks.flatMap { $0.nodes.flatMap(\.sources) }
    }
  }
}

/// Words typed over in place: which of the block's fields they are, the most it takes, and whether it is rich text.
public struct NessieEmailEdit: Decodable, Equatable, Sendable {
  public var field: String
  public var limit: Int
  public var rich: Bool
}

public enum NessieEmailFace: String, Decodable, Sendable { case body, heading, serif, mono }

public struct NessieEmailRun: Decodable, Equatable, Sendable {
  public var text: String
  public var color: String?
  public var face: NessieEmailFace?
  public var italic: Bool?
  public var size: Double?
  public var strike: Bool?
  public var underline: Bool?
  public var weight: Int?
}

public struct NessieEmailParagraph: Decodable, Equatable, Sendable {
  public var align: NessieEmailAlign?
  public var before: Double
  public var indent: Double
  public var marker: String?
  public var quote: Bool?
  public var runs: [NessieEmailRun]

  /// Its words with no marks: what a field types over and a screen reader says.
  public var words: String { runs.map(\.text).joined() }
}

public struct NessieEmailText: Decodable, Equatable, Sendable {
  public var align: NessieEmailAlign
  public var color: String
  public var edit: NessieEmailEdit?
  public var face: NessieEmailFace
  public var letterSpacing: Double
  public var lineHeight: Double
  public var paragraphs: [NessieEmailParagraph]
  public var phoneSize: Double?
  public var size: Double
  public var uppercase: Bool
  public var weight: Int
}

/// `source` is the host's name for a picture; nil is a place still waiting for one.
public struct NessieEmailPicture: Decodable, Equatable, Sendable {
  public var align: NessieEmailAlign
  public var alt: String
  public var height: Double?
  public var maxWidth: Double?
  public var radius: Double
  public var ratio: Double?
  public var share: Double
  public var source: String?
  public var square: Double?
}

public struct NessieEmailButton: Decodable, Equatable, Sendable {
  public var align: NessieEmailAlign
  public var background: String?
  public var border: String?
  public var color: String
  public var edit: NessieEmailEdit?
  public var full: Bool
  public var label: String
  public var paddingX: Double
  public var paddingY: Double
  public var radius: Double
  public var size: Double
}

public struct NessieEmailRule: Decodable, Equatable, Sendable {
  public var align: NessieEmailAlign
  public var color: String
  public var length: Double?
  public var share: Double
  public var thickness: Double
}

public struct NessieEmailBackground: Decodable, Equatable, Sendable {
  public var source: String?
  public var veil: String
  public var veilOpacity: Double
}

public struct NessieEmailBorder: Decodable, Equatable, Sendable {
  public var color: String
  public var dashed: Bool
  public var width: Double
}

/// Top, right, bottom, left.
public struct NessieEmailEdges: Decodable, Equatable, Sendable {
  public var top, right, bottom, left: Double

  public init(_ top: Double, _ right: Double, _ bottom: Double, _ left: Double) {
    self.top = top
    self.right = right
    self.bottom = bottom
    self.left = left
  }

  public init(from decoder: any Decoder) throws {
    var values = try decoder.unkeyedContainer()
    top = try values.decode(Double.self)
    right = try values.decode(Double.self)
    bottom = try values.decode(Double.self)
    left = try values.decode(Double.self)
  }
}

/// A surface around what it holds. `minHeight` counts its padding.
public struct NessieEmailFrame: Decodable, Equatable, Sendable {
  public var background: NessieEmailBackground?
  public var border: NessieEmailBorder?
  public var fill: String?
  public var minHeight: Double
  public var nodes: [NessieEmailNode]
  public var padding: NessieEmailEdges
  public var phonePadding: NessieEmailEdges?
  public var radius: Double
  public var valign: NessieEmailValign

  fileprivate var sources: [String] { [background?.source].compactMap { $0 } + nodes.flatMap(\.sources) }
}

/// `hug` is as wide as what it holds; `width` a fixed one.
public struct NessieEmailBox: Decodable, Equatable, Sendable {
  public var align: NessieEmailAlign
  public var frame: NessieEmailFrame
  public var hug: Bool
  public var width: Double?
}

public struct NessieEmailCell: Decodable, Equatable, Sendable {
  public enum Width: String, Decodable, Sendable { case share, fixed, fill, hug }
  public var frame: NessieEmailFrame
  public var size: Double
  public var width: Width
}

public struct NessieEmailRow: Decodable, Equatable, Sendable {
  public enum Phone: String, Decodable, Sendable { case stack, keep, pair }
  public var align: NessieEmailAlign
  public var cells: [NessieEmailCell]
  public var flip: Bool
  public var gapShare: Double
  public var hug: Bool
  public var phone: Phone
  public var stackGap: Double
}

/// A place that holds blocks of its own; `refuses` names the types that may not go there.
public struct NessieEmailSlot: Decodable, Equatable, Sendable {
  public var blocks: [NessieEmailBlock]
  public var id: String
  public var refuses: [String]
}

/// Where a block goes: the place it is held in and how many blocks of it stay before.
public struct NessieEmailPlace: Equatable, Sendable {
  /// The email itself, around every other place.
  public static let root = "root"
  public var slot: String
  public var index: Int

  public init(slot: String, index: Int) {
    self.slot = slot
    self.index = index
  }
}

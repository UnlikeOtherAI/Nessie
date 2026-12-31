import SwiftUI
#if !NESSIE_WIDGET_EXTENSION
import NessieUI
#endif

/// The sizes a person can pull a widget to on the Home Screen.
enum HomeWidgetSize: String, CaseIterable, Identifiable {
  case small, medium, large, extraLarge

  var id: String { rawValue }

  /// The room a design is laid out for. The Home Screen gives a little more or less on each device.
  var room: CGSize {
    switch self {
    case .small: return CGSize(width: 158, height: 158)
    case .medium: return CGSize(width: 338, height: 158)
    case .large: return CGSize(width: 338, height: 354)
    case .extraLarge: return CGSize(width: 715, height: 354)
    }
  }
}

/// A colour of a design, in each appearance.
struct HomeWidgetColor: Equatable {
  struct Channels: Equatable {
    let red, green, blue, alpha: Double

    /// `#RRGGBB` or `#RRGGBBAA`.
    init?(_ hex: String?) {
      guard let hex, hex.hasPrefix("#"), hex.count == 7 || hex.count == 9,
        let bits = UInt64(hex.dropFirst(), radix: 16) else { return nil }
      let whole = hex.count == 9 ? bits : bits << 8 | 0xFF
      func part(_ shift: UInt64) -> Double { Double(whole >> shift & 0xFF) / 255 }
      (red, green, blue, alpha) = (part(24), part(16), part(8), part(0))
    }

    var luminance: Double { 0.2126 * red + 0.7152 * green + 0.0722 * blue }
    var cgColor: CGColor { CGColor(srgbRed: red, green: green, blue: blue, alpha: alpha) }
    var color: Color { Color(.sRGB, red: red, green: green, blue: blue, opacity: alpha) }
  }

  let light, dark: Channels

  init?(_ json: HomeWidgetJSON) {
    let one = Channels(json.text)
    guard let light = one ?? Channels(json["light"].text), let dark = one ?? Channels(json["dark"].text)
    else { return nil }
    (self.light, self.dark) = (light, dark)
  }

  func channels(_ scheme: ColorScheme) -> Channels { scheme == .dark ? dark : light }
}

struct HomeWidgetBackground {
  enum Layer {
    case drawing(NessieVectorDocument, opacity: Double)
    case picture(focus: UnitPoint, opacity: Double)
    case shade(from: HomeWidgetColor, to: HomeWidgetColor, angle: Double)
  }

  let color: HomeWidgetColor
  let gradient: (to: HomeWidgetColor, angle: Double)?
  let layers: [Layer]

  init?(_ json: HomeWidgetJSON) {
    guard let color = HomeWidgetColor(json["color"]) else { return nil }
    self.color = color
    let second = json["gradient"]
    gradient = HomeWidgetColor(second["to"]).map { ($0, second["angle"].number ?? 90) }
    layers = json["layers"].items.compactMap { layer in
      let opacity = layer["opacity"].number ?? 1
      switch layer["type"].text {
      case "drawing": return NessieVectorDocument(svg: layer["svg"]).map { .drawing($0, opacity: opacity) }
      case "picture":
        let focus = layer["focus"]
        return .picture(focus: UnitPoint(x: focus["x"].number ?? 0.5, y: focus["y"].number ?? 0.5), opacity: opacity)
      case "shade":
        guard let from = HomeWidgetColor(layer["from"]), let to = HomeWidgetColor(layer["to"]) else { return nil }
        return .shade(from: from, to: to, angle: layer["angle"].number ?? 90)
      default: return nil
      }
    }
  }
}

extension NessieVectorDocument {
  fileprivate init?(svg: HomeWidgetJSON) {
    guard let text = svg.text else { return nil }
    self.init(Data(text.utf8))
  }
}

/// One part of a layout. The names are the ones of `packages/schemas/src/home-widgets.ts`.
struct HomeWidgetNode {
  enum Align: String {
    case start, center, end
  }

  struct Stack {
    let children: [HomeWidgetNode]
    let spacing: CGFloat?
    let align, justify: Align?
    let padding: CGSize
    let fill: HomeWidgetColor?
    let radius: CGFloat
  }

  struct Words {
    let text: String
    let size: CGFloat
    let weight: Font.Weight
    let design: Font.Design
    let color: HomeWidgetColor?
    let align: Align?
    let lines: Int
    let caps: Bool
  }

  struct Progress {
    let isRing: Bool
    let value: String
    let total: String?
    let color, track: HomeWidgetColor?
    let thickness: CGFloat
  }

  indirect enum Kind {
    case row(Stack), column(Stack), layer(Stack)
    case text(Words)
    case icon(name: String, size: CGFloat, color: HomeWidgetColor?)
    case drawing(NessieVectorDocument)
    case progress(Progress)
    case chart(source: String, column: String, isBars: Bool, color: HomeWidgetColor?)
    case list(source: String, max: Int, spacing: CGFloat, row: HomeWidgetNode, empty: HomeWidgetNode?)
    case spacer
    case divider(HomeWidgetColor?)
  }

  let kind: Kind
  let when, link: String?
  let width, height: CGFloat?
  let grow: Bool
  let opacity: Double

  /// Nil for a part this app does not know: the rest of the layout is still drawn.
  init?(_ json: HomeWidgetJSON, depth: Int = 0) {
    guard depth < 12, let type = json["type"].text, let kind = Self.kind(type, json, depth) else { return nil }
    self.kind = kind
    when = json["when"].text
    link = json["link"].text
    width = json["width"].length
    height = json["height"].length
    grow = json["grow"].flag ?? false
    opacity = json["opacity"].number ?? 1
  }

  private static func kind(_ type: String, _ json: HomeWidgetJSON, _ depth: Int) -> Kind? {
    let color = HomeWidgetColor(json["color"])
    switch type {
    case "row": return .row(stack(json, depth))
    case "column": return .column(stack(json, depth))
    case "layer": return .layer(stack(json, depth))
    case "text": return .text(words(json, color))
    case "icon": return json["name"].text.map { .icon(name: $0, size: json["size"].length ?? 16, color: color) }
    case "drawing": return NessieVectorDocument(svg: json["svg"]).map { .drawing($0) }
    case "progress":
      return .progress(Progress(
        isRing: json["shape"].text == "ring", value: json["value"].text ?? "", total: json["total"].text,
        color: color, track: HomeWidgetColor(json["track"]), thickness: json["thickness"].length ?? 6))
    case "chart":
      guard let source = json["source"].text, let column = json["column"].text else { return nil }
      return .chart(source: source, column: column, isBars: json["shape"].text == "bars", color: color)
    case "list":
      guard let source = json["source"].text, let row = HomeWidgetNode(json["row"], depth: depth + 1)
      else { return nil }
      return .list(
        source: source, max: Int(json["max"].number ?? 12), spacing: json["spacing"].length ?? 6, row: row,
        empty: HomeWidgetNode(json["empty"], depth: depth + 1))
    case "spacer": return .spacer
    case "divider": return .divider(color)
    default: return nil
    }
  }

  private static func stack(_ json: HomeWidgetJSON, _ depth: Int) -> Stack {
    let padding = json["padding"]
    return Stack(
      children: json["children"].items.compactMap { HomeWidgetNode($0, depth: depth + 1) },
      spacing: json["spacing"].length, align: json["align"].text.flatMap(Align.init),
      justify: json["justify"].text.flatMap(Align.init),
      padding: CGSize(
        width: padding.length ?? padding["x"].length ?? 0, height: padding.length ?? padding["y"].length ?? 0),
      fill: HomeWidgetColor(json["fill"]), radius: json["radius"].length ?? 0)
  }

  private static let weights: [String: Font.Weight] = [
    "medium": .medium, "semibold": .semibold, "bold": .bold, "heavy": .heavy,
  ]
  private static let designs: [String: Font.Design] = ["rounded": .rounded, "serif": .serif, "mono": .monospaced]

  private static func words(_ json: HomeWidgetJSON, _ color: HomeWidgetColor?) -> Words {
    Words(
      text: json["text"].text ?? "", size: json["size"].length ?? 14,
      weight: json["weight"].text.flatMap { weights[$0] } ?? .regular,
      design: json["font"].text.flatMap { designs[$0] } ?? .default, color: color,
      align: json["align"].text.flatMap(Align.init), lines: Int(json["lines"].number ?? 2),
      caps: json["caps"].flag ?? false)
  }
}

/// A widget somebody described: its look, and which values it shows (docs/standards/home-widgets.md).
struct HomeWidgetDesign {
  let name, summary: String
  let link: String?
  let ink: HomeWidgetColor
  let background: HomeWidgetBackground
  let sample: HomeWidgetContent
  let readsData: Bool
  /// The design as it was written, for the server and for the other devices.
  let document: Data
  private let layouts: [HomeWidgetSize: HomeWidgetNode]

  init?(document: Data) {
    guard let json = HomeWidgetJSON(data: document), let ink = HomeWidgetColor(json["ink"]),
      let background = HomeWidgetBackground(json["background"]) else { return nil }
    let sizes = HomeWidgetSize.allCases.compactMap { size in
      HomeWidgetNode(json["layouts"][size.rawValue]).map { (size, $0) }
    }
    guard !sizes.isEmpty else { return nil }
    self.document = document
    self.ink = ink
    self.background = background
    layouts = Dictionary(uniqueKeysWithValues: sizes)
    name = json["name"].text ?? ""
    summary = json["description"].text ?? ""
    link = json["link"].text
    sample = HomeWidgetContent(sources: json["sample"], fetchedAt: .now)
    readsData = !json["data"].items.isEmpty
  }

  func layout(_ size: HomeWidgetSize) -> HomeWidgetNode? {
    layouts[size] ?? (size == .extraLarge ? layouts[.large] : nil) ?? layouts.values.first
  }

  var sources: [Any] { HomeWidgetJSON(data: document)?["data"].raw as? [Any] ?? [] }
}

import Foundation
import SwiftUI

/// One run of styled text on a terminal line.
struct DevTerminalRun: Equatable {
  var text = ""
  var bold = false
  var underline = false
  var italic = false
  var fg: DevTerminalColor?
  var bg: DevTerminalColor?
}

/// A terminal line as styled runs; trailing blank cells are already trimmed.
struct DevTerminalLine: Equatable {
  var runs: [DevTerminalRun]
  var text: String { runs.map(\.text).joined() }
}

/// The sixteen ANSI colours the terminal speaks. The terminal is an excluded specialist
/// surface (docs/standards/mobile-design-system.md), so its palette is its own.
enum DevTerminalColor: String, Equatable, CaseIterable {
  case black, red, green, yellow, blue, magenta, cyan, white
  case brightBlack, brightRed, brightGreen, brightYellow
  case brightBlue, brightMagenta, brightCyan, brightWhite

  var color: Color {
    switch self {
    case .black: return Color(.sRGB, red: 0, green: 0, blue: 0)
    case .red: return Color(.sRGB, red: 0.8, green: 0.15, blue: 0.15)
    case .green: return Color(.sRGB, red: 0.15, green: 0.6, blue: 0.15)
    case .yellow: return Color(.sRGB, red: 0.75, green: 0.6, blue: 0)
    case .blue: return Color(.sRGB, red: 0.2, green: 0.35, blue: 0.85)
    case .magenta: return Color(.sRGB, red: 0.7, green: 0.2, blue: 0.7)
    case .cyan: return Color(.sRGB, red: 0, green: 0.6, blue: 0.65)
    case .white: return Color(.sRGB, red: 0.9, green: 0.9, blue: 0.9)
    case .brightBlack: return Color(.sRGB, red: 0.45, green: 0.45, blue: 0.45)
    case .brightRed: return Color(.sRGB, red: 1, green: 0.3, blue: 0.3)
    case .brightGreen: return Color(.sRGB, red: 0.3, green: 0.85, blue: 0.3)
    case .brightYellow: return Color(.sRGB, red: 0.95, green: 0.85, blue: 0.2)
    case .brightBlue: return Color(.sRGB, red: 0.4, green: 0.6, blue: 1)
    case .brightMagenta: return Color(.sRGB, red: 0.9, green: 0.4, blue: 0.95)
    case .brightCyan: return Color(.sRGB, red: 0.3, green: 0.9, blue: 0.95)
    case .brightWhite: return Color(.sRGB, red: 1, green: 1, blue: 1)
    }
  }

  fileprivate static func standard(_ code: Int, bright: Bool) -> DevTerminalColor? {
    let base = [
      Self.black, Self.red, Self.green, Self.yellow, Self.blue, Self.magenta, Self.cyan, Self.white,
    ]
    guard (0...7).contains(code) else { return nil }
    if !bright { return base[code] }
    return Self.allCases[8 + code]
  }
}

/// A small terminal emulator for the live session's `screen.ansi`: enough SGR styling and
/// cursor movement for a coding agent's output to read the way it did in xterm, without a
/// web view. Unknown sequences are skipped, never fatal. Mirrors DevTerminal.kt; the shared
/// fixtures in mobile/test/dev-terminal exercise both.
enum DevTerminal {
  static let width = 80
  /// The grid forgets nothing a person may still want; older lines scroll away past this.
  static let maxLines = 1_000

  private struct Cell: Equatable {
    var character: Character = " "
    var run = DevTerminalRun()
  }

  /// Renders the ANSI stream to styled lines, cursor movement applied.
  static func render(_ ansi: String) -> [DevTerminalLine] {
    var grid: [[Cell]] = [Array(repeating: Cell(), count: width)]
    var cursor = (x: 0, y: 0)
    var style = DevTerminalRun()
    var saved = (x: 0, y: 0)
    var index = ansi.startIndex

    func ensureLine(_ y: Int) {
      while grid.count <= y { grid.append(Array(repeating: Cell(), count: width)) }
    }
    func scrollIfNeeded() {
      while cursor.y >= maxLines {
        grid.removeFirst()
        cursor.y -= 1
        saved.y = max(0, saved.y - 1)
      }
      ensureLine(cursor.y)
    }
    func put(_ character: Character) {
      scrollIfNeeded()
      grid[cursor.y][cursor.x] = Cell(character: character, run: style)
      cursor.x += 1
      if cursor.x >= width { cursor.x = 0; cursor.y += 1 }
    }
    func eraseLine(_ mode: Int) {
      guard cursor.y < grid.count else { return }
      switch mode {
      case 1: for x in 0...min(cursor.x, width - 1) { grid[cursor.y][x] = Cell() }
      case 2: grid[cursor.y] = Array(repeating: Cell(), count: width)
      default: for x in min(cursor.x, width - 1)..<width { grid[cursor.y][x] = Cell() }
      }
    }

    while index < ansi.endIndex {
      let character = ansi[index]
      if character == "\u{1B}" {
        let next = ansi.index(after: index)
        guard next < ansi.endIndex else { break }
        let code = ansi[next]
        if code == "[" {
          // CSI: parameters, then an intermediate/final byte.
          var end = ansi.index(after: next)
          while end < ansi.endIndex {
            let value = ansi[end]
            if value == ";" || value.isASCII && value.isNumber || value == "?" || value == "!" || value == " " { end = ansi.index(after: end) } else { break }
          }
          guard end < ansi.endIndex else { break }
          let final = ansi[end]
          let raw = ansi[next...end].dropFirst().dropLast()
          let clean = raw.hasPrefix("?") || raw.hasPrefix("!") ? String(raw.dropFirst()) : String(raw)
          let params = clean.split(separator: ";", omittingEmptySubsequences: false).map { Int($0) ?? 0 }
          let at = { (position: Int) -> Int in position < params.count && params[position] > 0 ? params[position] : 0 }
          switch final {
          case "A": cursor.y = max(0, cursor.y - (at(0) == 0 ? 1 : at(0)))
          case "B": cursor.y = min(maxLines - 1, cursor.y + (at(0) == 0 ? 1 : at(0))); ensureLine(cursor.y)
          case "C": cursor.x = min(width - 1, cursor.x + (at(0) == 0 ? 1 : at(0)))
          case "D": cursor.x = max(0, cursor.x - (at(0) == 0 ? 1 : at(0)))
          case "E": cursor.y = min(maxLines - 1, cursor.y + (at(0) == 0 ? 1 : at(0))); cursor.x = 0; ensureLine(cursor.y)
          case "F": cursor.y = max(0, cursor.y - (at(0) == 0 ? 1 : at(0))); cursor.x = 0
          case "G": cursor.x = min(width - 1, max(0, at(0) == 0 ? 0 : at(0) - 1))
          case "H", "f":
            cursor.y = max(0, (at(0) == 0 ? 1 : at(0)) - 1)
            cursor.x = min(width - 1, max(0, (at(1) == 0 ? 1 : at(1)) - 1))
            ensureLine(cursor.y)
          case "d": cursor.y = max(0, (at(0) == 0 ? 1 : at(0)) - 1); ensureLine(cursor.y)
          case "J":
            if at(0) == 2 { grid = [Array(repeating: Cell(), count: width)]; cursor = (0, 0) }
            else if at(0) == 1 {
              for y in 0...min(cursor.y, grid.count - 1) {
                let end = y == cursor.y ? cursor.x : width - 1
                for x in 0...end { grid[y][x] = Cell() }
              }
            } else if at(0) == 0 {
              for y in cursor.y..<grid.count {
                let start = y == cursor.y ? cursor.x : 0
                for x in start..<width { grid[y][x] = Cell() }
              }
            }
          case "K": eraseLine(at(0))
          case "m":
            for position in 0..<max(params.count, 1) {
              let value = position < params.count ? params[position] : 0
              switch value {
              case 0: style = DevTerminalRun()
              case 1: style.bold = true
              case 3: style.italic = true
              case 4: style.underline = true
              case 22: style.bold = false
              case 23: style.italic = false
              case 24: style.underline = false
              case 30...37: style.fg = DevTerminalColor.standard(value - 30, bright: false)
              case 39: style.fg = nil
              case 40...47: style.bg = DevTerminalColor.standard(value - 40, bright: false)
              case 49: style.bg = nil
              case 90...97: style.fg = DevTerminalColor.standard(value - 90, bright: true)
              case 100...107: style.bg = DevTerminalColor.standard(value - 100, bright: true)
              default: break
              }
            }
          default: break
          }
          index = ansi.index(after: end)
          continue
        } else if code == "]" {
          // OSC: title and such, ended by BEL or ST; nothing of it draws.
          var end = next
          while end < ansi.endIndex {
            if ansi[end] == "\u{7}" { break }
            if ansi[end] == "\u{1B}", ansi.index(after: end) < ansi.endIndex,
              ansi[ansi.index(after: end)] == "\\" { break }
            end = ansi.index(after: end)
          }
          index = end < ansi.endIndex ? ansi.index(after: end) : ansi.endIndex
          continue
        } else {
          switch code {
          case "7": saved = cursor
          case "8": cursor = saved; scrollIfNeeded()
          case "c": grid = [Array(repeating: Cell(), count: width)]; cursor = (0, 0); style = DevTerminalRun()
          case "M": cursor.y = max(0, cursor.y - 1)
          default: break
          }
          index = ansi.index(after: next)
          continue
        }
      }
      switch character {
      case "\r": cursor.x = 0
      case "\n": cursor.x = 0; cursor.y += 1; scrollIfNeeded()
      case "\t":
        let target = min(width - 1, (cursor.x / 8 + 1) * 8)
        while cursor.x < target { put(" ") }
      case "\u{8}": cursor.x = max(0, cursor.x - 1)
      case "\u{7}": break
      default:
        if !character.isNewline { put(character) }
      }
      index = ansi.index(after: index)
    }

    var lines: [DevTerminalLine] = []
    for row in grid {
      var runs: [DevTerminalRun] = []
      var last: DevTerminalRun?
      var trimmed = row
      while let final = trimmed.last, final.character == " " {
        trimmed.removeLast()
        if trimmed.isEmpty { break }
      }
      for cell in trimmed {
        if last == cell.run {
          runs[runs.count - 1].text.append(cell.character)
        } else {
          var run = cell.run
          run.text = String(cell.character)
          runs.append(run)
        }
        last = cell.run
      }
      lines.append(DevTerminalLine(runs: runs))
    }
    while let last = lines.last, last.text.isEmpty { lines.removeLast() }
    return lines
  }
}

/// The session screen as a person reads it: colours, weight, italics and cursor movement applied,
/// one monospace line per terminal row, wide screens scroll sideways.
struct DevTerminalView: View {
  let ansi: String

  var body: some View {
    ScrollView(.horizontal) {
      Text(Self.attributed(DevTerminal.render(ansi)))
        .font(.system(.callout, design: .monospaced))
        .lineLimit(1)
        .frame(maxWidth: .infinity, alignment: .leading)
        .textSelection(.enabled)
    }
  }

  private static func attributed(_ lines: [DevTerminalLine]) -> AttributedString {
    var result = AttributedString()
    for (index, line) in lines.enumerated() {
      if index > 0 { result.append(AttributedString("\n")) }
      for run in line.runs {
        var chunk = AttributedString(run.text)
        var font = Font.system(.callout, design: .monospaced)
        if run.bold { font = font.bold() }
        if run.italic { font = font.italic() }
        chunk.font = font
        if let fg = run.fg { chunk.foregroundColor = fg.color }
        if let bg = run.bg { chunk.backgroundColor = bg.color }
        if run.underline { chunk.underlineStyle = .single }
        result.append(chunk)
      }
    }
    return result
  }
}

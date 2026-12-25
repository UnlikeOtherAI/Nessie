import Foundation

/// A thought process as words a person can read (`thinking-presentation.ts`). Presentation only: the record stays
/// whole, and nothing here reads intent — these are JSON and code delimiters and legacy tool ids.
enum ChatThinking {
  static func readable(_ content: String) -> String {
    let prose = Array(content.replacingOccurrences(
      of: #"```[\s\S]*?(?:```|$)"#, with: "", options: .regularExpression).unicodeScalars)
    var result = String.UnicodeScalarView()
    var depth = 0
    var quoted = false
    var escaped = false
    for (at, scalar) in prose.enumerated() {
      if depth == 0 {
        if (scalar == "{" || scalar == "[") && opensData(prose, after: at) {
          depth = 1
        } else {
          result.append(scalar)
        }
        continue
      }
      if escaped {
        escaped = false
      } else if quoted && scalar == "\\" {
        escaped = true
      } else if scalar == "\"" {
        quoted.toggle()
      } else if !quoted {
        if scalar == "{" || scalar == "[" { depth += 1 }
        if scalar == "}" || scalar == "]" { depth -= 1 }
      }
    }
    return String(result).trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private static func opensData(_ prose: [Unicode.Scalar], after at: Int) -> Bool {
    var next = at + 1
    while next < prose.count && prose[next].properties.isWhitespace { next += 1 }
    guard next < prose.count else { return true }
    if "\"{[]}-".unicodeScalars.contains(prose[next]) || ("0"..."9").contains(prose[next]) { return true }
    let word = String(String.UnicodeScalarView(prose[next...].prefix { $0.properties.isAlphabetic || $0 == "_" }))
    return ["true", "false", "null"].contains(word)
  }

  /// Older chunks hold `tool_id: {arguments}`; only the action's name is shown.
  static func toolProgress(_ content: String) -> String {
    guard let match = content.range(
      of: #"^[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?=:|\s|$)"#, options: .regularExpression)
    else { return readable(content) }
    let tool = String(content[match])
    if tool == "executor_mcp_call" { return L("Working with a connected app.") }
    return String(format: L("Using %@"), tool.replacingOccurrences(of: "_", with: " "))
  }

  /// One entry or block in words; empty when there is nothing a person can read in it.
  static func words(kind: String, text: String) -> String {
    switch kind {
    case "status":
      switch text {
      case "checking_completion": return L("Checking the answer is complete…")
      case "continuing": return L("Continuing the requested work…")
      default: return readable(text).isEmpty ? L("Thinking…") : readable(text)
      }
    case "tool": return toolProgress(text.trimmingCharacters(in: .whitespacesAndNewlines))
    default: return readable(text)
    }
  }

  /// The last lines of a working run: what followed the newest platform notice or message it read, with the
  /// recorder's reasoning flushes joined back into passages.
  static func ticker(_ thoughts: [(kind: String, text: String)], limit: Int) -> [String] {
    var current = thoughts[...]
    if let boundary = thoughts.lastIndex(where: { $0.kind == "status" || $0.kind == "message" }) {
      current = thoughts[(boundary < thoughts.count - 1 ? boundary + 1 : boundary)...]
    }
    var lines: [String] = []
    var passage = ""
    func flush() {
      lines += readable(passage).split(whereSeparator: \.isNewline)
        .map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
      passage = ""
    }
    for thought in current {
      if thought.kind == "reasoning" {
        passage += thought.text
        continue
      }
      flush()
      if thought.kind == "message" {
        lines.append(L("Reading new messages…"))
      } else {
        let said = words(kind: thought.kind, text: thought.text)
        if !said.isEmpty { lines.append(thought.kind == "tool" ? "⚙ " + said : said) }
      }
    }
    flush()
    return Array(lines.suffix(limit))
  }
}

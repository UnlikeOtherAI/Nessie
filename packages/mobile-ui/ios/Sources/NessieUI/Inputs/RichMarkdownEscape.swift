import Foundation

/// Typed text stays the text that was typed. A character gets a backslash only where Markdown would
/// otherwise read it as formatting: "Hello." and "e-mail" are stored as they are, "- item" is not.
/// `RichMarkdownEscape.kt` and `rich-markdown-escape.ts` hold the same rule.
enum RichMarkdownEscape {
  /// `before` and `after` are the stored text on the same line around the place that is typed into.
  /// Inside the words of a link both square brackets would end or break it.
  static func words(_ input: String, before: String, after: String, inLink: Bool = false) -> String {
    let typed = Array(input)
    var line = before
    var output = ""
    for (index, character) in typed.enumerated() {
      let next = index + 1 < typed.count ? typed[index + 1] : after.first
      let isTyped = index + 1 < typed.count
      if isFormatting(character, line: line, next: next, isTyped: isTyped, inLink: inLink) {
        output.append("\\")
        line.append("\\")
      }
      output.append(character)
      if character.isNewline { line = "" } else { line.append(character) }
    }
    return output
  }

  private static func isFormatting(
    _ character: Character, line: String, next: Character?, isTyped: Bool, inLink: Bool
  ) -> Bool {
    let previous = line.last
    switch character {
    case "\\", "*", "\u{0060}": return true
    // Inside a word it is only a character: first_name. After one it can still close an open one.
    case "_":
      if isAddress(line) { return false }
      return previous?.isLetter != true && previous?.isNumber != true || matches(#"(?<![\w\\])_(?=\S)"#, line)
    case "~": return !isAddress(line) && (previous == "~" || next == "~")
    // The next character may still be typed, so an open bracket is trusted only inside a paste.
    case "<": return !(isTyped && next?.isWhitespace == true)
    case ";": return !isAddress(line) && matches(#"&(?:#\d+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*)$"#, line)
    default: return inLink && "[]".contains(character) || isLink(character, line: line, next: next)
    }
  }

  /// The brackets and marks that make a link, a picture or a footnote of the words around them.
  private static func isLink(_ character: Character, line: String, next: Character?) -> Bool {
    switch character {
    case "]": return next.map { "([:".contains($0) } == true
    case "(": return line.last == "]"
    case ":": return line.last == "]" && matches(#"^[ \t]*\["#, line)
    case "!": return next == "["
    default: return false
    }
  }

  /// A web address is linked as a whole. A backslash inside it would cut the link short.
  private static func isAddress(_ line: String) -> Bool {
    let word = line.split(whereSeparator: \.isWhitespace).last ?? ""
    return line.last?.isWhitespace == false && (word.contains("://") || word.hasPrefix("www."))
  }

  /// Where a backslash turns the line back into plain text, when it would read as a heading, a quote,
  /// a list, a rule or a table.
  static func marker(_ line: String) -> Int? {
    let number = #"\d{1,9}(?=[.)](?:[ \t]|$))"#
    let symbol = #"(?=#{1,6}(?:[ \t]|$)|>|[-*+](?:[ \t]|$)|-{2,}[ \t]*$|=+[ \t]*$|\|)"#
    return end("^[ \t]*(?:" + number + "|" + symbol + ")", line)
  }

  /// The length of the list and quote markers that come before what is edited.
  static func container(_ before: String) -> Int {
    end(#"^(?:[ \t]*(?:>|[-*+][ \t]|\d{1,9}[.)][ \t]))+[ \t]*"#, before) ?? 0
  }

  /// "-" alone is a list, "-5" is not: the backslash the first character needed goes when the second one comes.
  static func isReleasable(_ before: String) -> Bool {
    matches(#"^[ \t]*(?:\\[-+#=]|\d{1,9}\\[.)])$"#, before)
  }

  private static func matches(_ pattern: String, _ text: String) -> Bool {
    text.range(of: pattern, options: .regularExpression) != nil
  }

  private static func end(_ pattern: String, _ text: String) -> Int? {
    text.range(of: pattern, options: .regularExpression).map { NSRange($0, in: text).upperBound }
  }
}

extension NessieRichMarkdown {
  /// Markdown also reads what a line begins with. The lines an edit made or changed are looked at as a
  /// whole, so "1." is escaped at the moment it starts a list and "3.50" never is. A list, a quote or a
  /// heading that already stood before the edit stays one.
  func settled(_ edit: LiteralEdit) -> LiteralEdit {
    let first = source.lineRange(for: NSRange(location: edit.range.location, length: 0))
    let last = source.lineRange(for: NSRange(location: NSMaxRange(edit.range), length: 0))
    let before = source.substring(with: NSRange(location: first.location, length: edit.range.location - first.location))
    func words(_ range: NSRange) -> String {
      source.substring(with: range).trimmingCharacters(in: .newlines)
    }
    let after = words(NSRange(location: NSMaxRange(edit.range), length: NSMaxRange(last) - NSMaxRange(edit.range)))
    var caret = edit.caret - first.location
    var lines = (before + edit.text + after).components(separatedBy: "\n")
    var offset = 0
    for index in lines.indices {
      var line = lines[index] as NSString
      let skipped = index == 0 ? RichMarkdownEscape.container(before) : 0
      let lead = index == 0 ? (before as NSString).substring(from: skipped) : ""
      if index == 0, RichMarkdownEscape.isReleasable(lead) {
        let backslash = NSRange(location: before.utf16.count - 2, length: 1)
        let bare = line.replacingCharacters(in: backslash, with: "") as NSString
        if RichMarkdownEscape.marker(bare.substring(from: skipped)) == nil {
          line = bare
          caret -= 1
        }
      }
      let stood = index == 0 && RichMarkdownEscape.marker((words(first) as NSString).substring(from: skipped))
        .map { $0 < lead.utf16.count } == true
      let follows = index == lines.count - 1 && RichMarkdownEscape.marker(words(last))
        .map { last.location + $0 >= NSMaxRange(edit.range) } == true &&
        line.substring(to: line.length - after.utf16.count).allSatisfy(\.isWhitespace)
      if !stood, !follows, let place = RichMarkdownEscape.marker(line.substring(from: skipped)) {
        line = line.replacingCharacters(in: NSRange(location: skipped + place, length: 0), with: "\\") as NSString
        if offset + skipped + place < caret { caret += 1 }
      }
      lines[index] = line as String
      offset += line.length + 1
    }
    let end = NSMaxRange(edit.range) + after.utf16.count
    return LiteralEdit(
      range: NSRange(location: first.location, length: end - first.location), text: lines.joined(separator: "\n"),
      caret: first.location + caret, continues: edit.continues)
  }
}

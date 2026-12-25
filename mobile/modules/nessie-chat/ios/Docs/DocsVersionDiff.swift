import Foundation

/// One stretch of an old version compared with the current one: the text without what was added is the old version,
/// without what was removed it is the current one.
struct DocsChange: Hashable {
  enum Kind: String { case same, removed, added, formatting }
  let kind: Kind
  var text: String
  /// The formatting the words have: bold, heading-2, link and so on.
  let marks: String
}

/// The web's word-by-word comparison (`version-history-diff.ts`), answered as one text in reading order.
enum DocsVersionDiff {
  private struct Token {
    let text: String
    let marks: String
  }

  private static let maxCells = 1_000_000

  static func changes(from old: DocsContent, to current: DocsContent) -> [DocsChange] {
    compare(tokens(old), tokens(current))
  }

  /// Two plain texts, such as two saved versions of a letter.
  static func changes(from old: String, to current: String) -> [DocsChange] {
    var before: [Token] = []
    var after: [Token] = []
    split(old, "", into: &before)
    split(current, "", into: &after)
    return compare(before, after)
  }

  // MARK: Words

  /// Words and the spaces between them. A Markdown body is compared as its own text, as on the web.
  private static func tokens(_ content: DocsContent) -> [Token] {
    var found: [Token] = []
    if let markdown = content.markdown {
      split(markdown, "", into: &found)
    } else {
      content.blocks.forEach { append($0, into: &found) }
    }
    while found.first?.text == "\n" { found.removeFirst() }
    while found.last?.text == "\n" { found.removeLast() }
    return found
  }

  private static func split(_ text: String, _ marks: String, into found: inout [Token]) {
    var word = ""
    var spaces = false
    for character in text {
      if character.isWhitespace != spaces, !word.isEmpty {
        found.append(Token(text: word, marks: marks))
        word = ""
      }
      spaces = character.isWhitespace
      word.append(character)
    }
    if !word.isEmpty { found.append(Token(text: word, marks: marks)) }
  }

  private static func newline(_ found: inout [Token]) {
    if let last = found.last, !last.text.hasSuffix("\n") { found.append(Token(text: "\n", marks: "")) }
  }

  private static func append(_ items: [DocsInline], _ extra: [String], into found: inout [Token]) {
    for item in items {
      if case .lineBreak = item {
        found.append(Token(text: "\n", marks: ""))
        continue
      }
      var marks = DocsMark.nesting.filter(item.marks.contains).map(\.rawValue)
      if case .link = item { marks.append("link") }
      split(item.words, (marks + extra).joined(separator: "|"), into: &found)
    }
  }

  private static func append(_ block: DocsBlock, into found: inout [Token]) {
    newline(&found)
    switch block {
    case .paragraph(let items): append(items, [], into: &found)
    case .heading(let level, let items): append(items, ["heading-\(level)"], into: &found)
    case .quote(let blocks): blocks.forEach { append($0, into: &found) }
    case .list(_, _, _, let items):
      for item in items {
        newline(&found)
        found.append(Token(text: "• ", marks: item.checked.map { $0 ? "done" : "open" } ?? ""))
        item.blocks.enumerated().forEach { index, inner in
          // The item's own line follows its bullet; what sits inside it starts a new one.
          if index == 0, case .paragraph(let items) = inner {
            append(items, [], into: &found)
          } else {
            append(inner, into: &found)
          }
        }
      }
    case .code(_, let text): split(text, "code", into: &found)
    case .table(let rows): rows.forEach { row in row.forEach { $0.blocks.forEach { append($0, into: &found) } } }
    case .image(let source, let alternate, _):
      found.append(Token(text: alternate.isEmpty ? source : alternate, marks: "image:" + source))
    case .unsupported(_, let text): split(text, "", into: &found)
    case .rule, .embed: break
    }
    newline(&found)
  }

  // MARK: Comparison

  private enum Step {
    case same(Token, format: Bool)
    case removed(Token)
    case added(Token)
  }

  private static func steps(_ old: [Token], _ new: [Token]) -> [Step] {
    let columns = new.count + 1
    if old.count * new.count > maxCells { return old.map(Step.removed) + new.map(Step.added) }
    var lengths = [UInt32](repeating: 0, count: (old.count + 1) * columns)
    for oldIndex in old.indices.reversed() {
      for newIndex in new.indices.reversed() {
        let cell = oldIndex * columns + newIndex
        lengths[cell] = old[oldIndex].text == new[newIndex].text
          ? 1 + lengths[cell + columns + 1]
          : max(lengths[cell + columns], lengths[cell + 1])
      }
    }
    var found: [Step] = []
    var oldIndex = 0
    var newIndex = 0
    while oldIndex < old.count || newIndex < new.count {
      if oldIndex < old.count, newIndex < new.count, old[oldIndex].text == new[newIndex].text {
        found.append(.same(new[newIndex], format: old[oldIndex].marks != new[newIndex].marks))
        oldIndex += 1
        newIndex += 1
      } else if oldIndex < old.count, newIndex >= new.count
        || lengths[(oldIndex + 1) * columns + newIndex] >= lengths[oldIndex * columns + newIndex + 1] {
        found.append(.removed(old[oldIndex]))
        oldIndex += 1
      } else {
        found.append(.added(new[newIndex]))
        newIndex += 1
      }
    }
    return found
  }

  /// Words side by side that changed in the same way are one passage. A space between two of them that both
  /// versions have belongs to the passage, so a rewritten sentence is not cut into single words.
  private static func compare(_ old: [Token], _ new: [Token]) -> [DocsChange] {
    var found: [DocsChange] = []
    var removed: [Token] = []
    var added: [Token] = []
    var space: Token?
    func add(_ kind: DocsChange.Kind, _ token: Token) {
      if let last = found.last, last.kind == kind, last.marks == token.marks {
        found[found.count - 1].text += token.text
      } else {
        found.append(DocsChange(kind: kind, text: token.text, marks: token.marks))
      }
    }
    func close() {
      removed.forEach { add(.removed, $0) }
      added.forEach { add(.added, $0) }
      removed = []
      added = []
      if let kept = space { add(.same, kept) }
      space = nil
    }
    /// Runs before a word is added to its side of the passage; `other` is the side it does not go to.
    func bridge(_ other: [Token]) {
      guard let kept = space else { return }
      guard !other.isEmpty else { return close() }
      removed.append(kept)
      added.append(kept)
      space = nil
    }
    for step in steps(old, new) {
      switch step {
      case .removed(let token):
        bridge(added)
        removed.append(token)
      case .added(let token):
        bridge(removed)
        added.append(token)
      case .same(let token, let format):
        let isPassage = !removed.isEmpty || !added.isEmpty
        if isPassage, space == nil, !token.text.contains("\n"), token.text.allSatisfy(\.isWhitespace) {
          space = token
        } else {
          close()
          add(format ? .formatting : .same, token)
        }
      }
    }
    close()
    return found
  }
}

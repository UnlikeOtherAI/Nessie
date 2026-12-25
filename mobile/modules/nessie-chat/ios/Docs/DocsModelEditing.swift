import Foundation

/// The styles a new run takes: marks, and the link it continues when it stands inside one.
struct DocsStyle: Hashable {
  var marks: Set<DocsMark> = []
  var href: String?
  var element = 1

  func run(_ words: String) -> DocsInline {
    href.map { .link(words, marks: marks, href: $0, element: element) } ?? .text(words, marks: marks)
  }

  /// Runs for what a person typed: a line break for every newline.
  func runs(_ input: String) -> [DocsInline] {
    var result: [DocsInline] = []
    for (index, piece) in input.components(separatedBy: "\n").enumerated() {
      if index > 0 { result.append(.lineBreak) }
      if !piece.isEmpty { result.append(run(piece)) }
    }
    return result
  }
}

extension Set where Element == DocsMark {
  /// These marks with one turned round. Inline code stands alone, as in the web editor: it takes the place of
  /// every other mark, and none joins it.
  func docsToggled(_ mark: DocsMark) -> Set<DocsMark> {
    if contains(mark) { return subtracting([mark]) }
    if mark == .code { return [.code] }
    return contains(.code) ? self : union([mark])
  }
}

extension DocsInline {
  fileprivate func docsMarked(_ mark: DocsMark, _ on: Bool) -> DocsInline {
    guard marks.contains(mark) != on else { return self }
    if on, mark == .code { return .text(words, marks: [.code]) }
    return styled(marks.docsToggled(mark))
  }
}

extension Array where Element == DocsInline {
  /// The characters a line shows, as the text views count them (UTF-16 units).
  var docsText: String { map(\.words).joined() }

  /// The run the character at `offset` belongs to, atoms included.
  func docsItem(at offset: Int) -> DocsInline? {
    var position = 0
    for item in self {
      position += item.words.utf16.count
      if offset < position { return item }
    }
    return nil
  }

  /// A range brought inside the line.
  func docsRange(_ range: NSRange) -> (start: Int, end: Int) {
    let length = docsText.utf16.count
    let start = Swift.min(Swift.max(0, range.location), length)
    return (start, Swift.min(Swift.max(start, range.location + range.length), length))
  }

  /// The marks every word of `range` carries. Names, page links and line breaks take none and do not count.
  /// A caret has the marks of the character before it, or of the first one at the start of the line.
  func docsMarks(in range: NSRange) -> Set<DocsMark> {
    let (start, end) = docsRange(range)
    if start == end { return docsItem(at: Swift.max(0, start - 1))?.marks ?? [] }
    var all: Set<DocsMark>?
    var position = 0
    for item in self {
      let here = position + item.words.utf16.count
      if item.isWords, position < end, here > start {
        all = all.map { $0.intersection(item.marks) } ?? item.marks
      }
      position = here
    }
    return all ?? []
  }

  /// Splits the run that straddles `offset`, so an edit there touches whole runs. An atom is never split.
  private mutating func cut(at offset: Int) {
    var position = 0
    for (index, item) in enumerated() {
      let end = position + item.words.utf16.count
      defer { position = end }
      guard item.isWords, offset > position, offset < end else { continue }
      let words = item.words as NSString
      let inside = offset - position
      let cut = utf16LowSurrogate(words.character(at: inside)) ? inside - 1 : inside
      self[index] = item.replacingWords(words.substring(to: cut))
      insert(item.replacingWords(words.substring(from: cut)), at: index + 1)
      return
    }
  }

  private func utf16LowSurrogate(_ unit: unichar) -> Bool { (0xDC00...0xDFFF).contains(unit) }

  /// The styles of the character before `offset`; at the start of the line, those of the first character.
  private func style(before offset: Int) -> DocsStyle {
    let length = docsText.utf16.count
    guard length > 0, let item = docsItem(at: offset > 0 ? offset - 1 : 0) else { return DocsStyle() }
    guard case .link(_, let marks, let href, let element) = item else { return DocsStyle(marks: item.marks) }
    // A link continues only while the caret stands inside the text.
    return DocsStyle(marks: marks, href: offset > 0 && offset < length ? href : nil, element: element)
  }

  private mutating func consolidate() {
    var result: [DocsInline] = []
    for item in self {
      if let last = result.last, last.signature == item.signature, last.isWords {
        result[result.count - 1] = last.replacingWords(last.words + item.words)
      } else {
        result.append(item)
      }
    }
    self = result
  }

  /// Edits the line as a person typed: `input` takes the place of `range`, in the styles of the text before it.
  /// An atom the edit touches goes whole. `pending` replaces the marks of the text before it. Says where the caret
  /// stands afterwards.
  @discardableResult
  mutating func docsReplace(_ range: NSRange, with input: String, pending: Set<DocsMark>? = nil) -> Int {
    let (start, _) = docsRange(range)
    var style = self.style(before: start)
    if let pending {
      style.marks = pending
      if pending.contains(.code) { style.href = nil }
    }
    return docsPut(style.runs(input), over: range)
  }

  /// Puts a link to another page in place of `range`. Says where the caret stands afterwards.
  mutating func docsWikilink(_ range: NSRange, title: String, pageID: String) -> Int {
    docsPut([.wikilink(title: title, pageID: pageID)], over: range)
  }

  /// A caret in the middle of an atom stands behind it: typing there never breaks a name or a link to a page.
  private func docsPlace(_ range: NSRange) -> (start: Int, end: Int) {
    let (start, end) = docsRange(range)
    guard start == end else { return (start, end) }
    var position = 0
    for item in self {
      let here = position + item.words.utf16.count
      if !item.isWords, start > position, start < here { return (here, here) }
      position = here
    }
    return (start, end)
  }

  private mutating func docsPut(_ runs: [DocsInline], over range: NSRange) -> Int {
    let (start, end) = docsPlace(range)
    cut(at: start)
    cut(at: end)
    var position = 0
    var before: [DocsInline] = []
    var after: [DocsInline] = []
    for item in self {
      let here = position + item.words.utf16.count
      let startHere = position
      position = here
      if here > start, startHere < end, here > startHere { continue }
      if startHere >= end { after.append(item) } else { before.append(item) }
    }
    self = before + runs + after
    consolidate()
    return before.docsText.utf16.count + runs.docsText.utf16.count
  }

  /// Turns a mark on for the words of `range`, or off when every one of them already carries it.
  mutating func docsToggle(_ mark: DocsMark, in range: NSRange) {
    let (start, end) = docsRange(range)
    guard end > start else { return }
    let on = !docsMarks(in: range).contains(mark)
    cut(at: start)
    cut(at: end)
    var position = 0
    for index in indices {
      let here = position + self[index].words.utf16.count
      if self[index].isWords, position < end, here > start { self[index] = self[index].docsMarked(mark, on) }
      position = here
    }
    consolidate()
  }

  /// The link the caret or the whole of `range` stands in, and all its words. The words after the caret count first.
  func docsLinkAround(_ range: NSRange) -> (href: String, range: NSRange)? {
    let (start, end) = docsRange(range)
    var links: [(href: String, element: Int, start: Int, end: Int)] = []
    var position = 0
    for item in self {
      let here = position + item.words.utf16.count
      if case .link(_, _, let href, let element) = item {
        if let last = links.last, last.element == element, last.href == href, last.end == position {
          links[links.count - 1].end = here
        } else {
          links.append((href, element, position, here))
        }
      }
      position = here
    }
    let around = links.filter { $0.start <= start && $0.end >= end }
    return (around.first { $0.end > start } ?? around.last).map {
      ($0.href, NSRange(location: $0.start, length: $0.end - $0.start))
    }
  }

  /// Gives `range` a destination. Nil takes it away, and the words keep their other styles.
  mutating func docsLink(_ range: NSRange, to href: String?) {
    let (start, end) = docsRange(range)
    guard end > start else { return }
    cut(at: start)
    cut(at: end)
    let element = docsNextLink
    var position = 0
    for index in indices {
      let here = position + self[index].words.utf16.count
      let inside = self[index].isWords && position >= start && here <= end
      position = here
      guard inside else { continue }
      if let href {
        if case .text(_, let marks) = self[index], marks.contains(.code) { continue }
        self[index] = .link(self[index].words, marks: self[index].marks, href: href, element: element)
      } else if case .link(let words, let marks, _, _) = self[index] {
        self[index] = .text(words, marks: marks)
      }
    }
    consolidate()
  }
}

extension Array where Element == DocsInline {
  /// Makes the line say `text`, as a text view reports it: only the part that changed is replaced, so the styles,
  /// links and names around it stay.
  mutating func docsType(_ text: String) {
    let old = Array<UInt16>(docsText.utf16)
    let new = Array<UInt16>(text.utf16)
    guard old != new else { return }
    let limit = Swift.min(old.count, new.count)
    var prefix = 0
    while prefix < limit, old[prefix] == new[prefix] { prefix += 1 }
    // Never cut between the two halves of one character.
    if prefix > 0, (0xD800...0xDBFF).contains(old[prefix - 1]) { prefix -= 1 }
    var suffix = 0
    while suffix < limit - prefix, old[old.count - 1 - suffix] == new[new.count - 1 - suffix] { suffix += 1 }
    if suffix > 0, (0xDC00...0xDFFF).contains(old[old.count - suffix]) { suffix -= 1 }
    let inserted = String(decoding: new[prefix..<(new.count - suffix)], as: UTF16.self)
    docsReplace(NSRange(location: prefix, length: old.count - prefix - suffix), with: inserted)
  }
}

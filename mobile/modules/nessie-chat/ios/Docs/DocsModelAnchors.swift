import Foundation

/// Where a note belongs: the words it was made on, what stood around them, and how far into the text they were.
/// The rules are those of `packages/schemas/src/kb-anchor.ts`. Every number counts UTF-16 units, as the web does.
struct DocsAnchor: Hashable {
  /// How much of the text on each side is kept with the words.
  static let context = 32

  var quote: String
  var prefix = ""
  var suffix = ""
  var startOffset = 0
}

/// The text of a document as one string with nothing between its blocks, and where in it every line stands.
/// A line break is shown as one character of its line and is none of this text.
struct DocsPassages {
  private struct Piece {
    /// Where the piece starts in its line, and in the whole text.
    let shown: Int
    let start: Int
    let length: Int
  }

  let text: NSString
  private let lines: [[Int]: [Piece]]

  init(_ blocks: [DocsBlock]) {
    var reader = Reader()
    reader.read(blocks, under: [])
    text = reader.text
    lines = reader.lines
  }

  /// The words selected in a line. Of words that run over a line break it takes those before it, because no note
  /// is found again across one. Nil when nothing but blanks is left.
  func anchor(at path: [Int], _ selected: NSRange) -> DocsAnchor? {
    let end = NSMaxRange(selected)
    let covered = (lines[path] ?? []).filter { $0.shown < end && $0.shown + $0.length > selected.location }
    guard let first = covered.first else { return nil }
    var last = first
    for piece in covered.dropFirst() {
      guard piece.shown == last.shown + last.length else { break }
      last = piece
    }
    let start = first.start + max(0, selected.location - first.shown)
    let stop = last.start + min(last.length, end - last.shown)
    let quote = text.substring(with: stretch(start, stop))
    guard !quote.allSatisfy(\.isWhitespace) else { return nil }
    return DocsAnchor(
      quote: quote, prefix: around(max(0, start - DocsAnchor.context), start),
      suffix: around(stop, min(text.length, stop + DocsAnchor.context)), startOffset: start)
  }

  /// Where the words of a note are now: where most of what stood around them still does, and of those places the
  /// nearest to where they were. Nil when the words are gone.
  func find(_ anchor: DocsAnchor) -> NSRange? {
    let quote = anchor.quote as NSString
    guard quote.length > 0 else { return nil }
    var best: (place: Int, score: Int)?
    var from = 0
    while from < text.length {
      let rest = NSRange(location: from, length: text.length - from)
      let found = text.range(of: anchor.quote, options: .literal, range: rest)
      guard found.location != NSNotFound else { break }
      let place = found.location
      let score = (stands(anchor.prefix, endingAt: place) ? 2 : 0)
        + (stands(anchor.suffix, startingAt: place + quote.length) ? 2 : 0)
      if let known = best {
        let isCloser = abs(place - anchor.startOffset) < abs(known.place - anchor.startOffset)
        if score > known.score || (score == known.score && isCloser) { best = (place, score) }
      } else {
        best = (place, score)
      }
      from = place + 1
    }
    return best.map { NSRange(location: $0.place, length: quote.length) }
  }

  /// The part of every line that a stretch of the text covers, in the characters the line shows.
  func shown(_ range: NSRange) -> [[Int]: NSRange] {
    lines.compactMapValues { pieces -> NSRange? in
      let covered = pieces.filter { $0.start < NSMaxRange(range) && $0.start + $0.length > range.location }
      guard let first = covered.first, let last = covered.last else { return nil }
      let start = first.shown + max(0, range.location - first.start)
      let end = last.shown + min(last.length, NSMaxRange(range) - last.start)
      return NSRange(location: start, length: end - start)
    }
  }

  private func stretch(_ start: Int, _ end: Int) -> NSRange { NSRange(location: start, length: end - start) }

  /// A stretch beside the words, without half an emoji at the end that was cut.
  private func around(_ start: Int, _ end: Int) -> String {
    var start = start, end = end
    if start < end, start > 0, UTF16.isTrailSurrogate(text.character(at: start)) { start += 1 }
    if start < end, end < text.length, UTF16.isLeadSurrogate(text.character(at: end - 1)) { end -= 1 }
    return text.substring(with: stretch(start, end))
  }

  private func stands(_ words: String, endingAt end: Int) -> Bool {
    stands(words, startingAt: end - (words as NSString).length)
  }

  private func stands(_ words: String, startingAt start: Int) -> Bool {
    let length = (words as NSString).length
    guard length > 0, start >= 0, start + length <= text.length else { return false }
    return (text.substring(with: NSRange(location: start, length: length)) as NSString).isEqual(to: words)
  }

  private struct Reader {
    let text = NSMutableString()
    var lines: [[Int]: [Piece]] = [:]

    mutating func read(_ blocks: [DocsBlock], under path: [Int]) {
      for (index, block) in blocks.enumerated() {
        let here = path + [index]
        switch block {
        case .paragraph(let items), .heading(_, let items):
          line(items, at: here)
        case .quote(let inner):
          read(inner, under: here)
        case .list(_, _, _, let items):
          for (number, item) in items.enumerated() { read(item.blocks, under: here + [number]) }
        case .table(let rows):
          for (row, cells) in rows.enumerated() {
            for (column, cell) in cells.enumerated() { read(cell.blocks, under: here + [row, column]) }
          }
        case .code(_, let words), .unsupported(_, let words):
          text.append(words)
        case .image, .rule, .embed:
          break
        }
      }
    }

    private mutating func line(_ items: [DocsInline], at path: [Int]) {
      var pieces: [Piece] = []
      var shown = 0
      for item in items {
        let length = item.words.utf16.count
        if item != .lineBreak, length > 0 {
          pieces.append(Piece(shown: shown, start: text.length, length: length))
          text.append(item.words)
        }
        shown += length
      }
      lines[path] = pieces
    }
  }
}

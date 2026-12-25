import CoreText
import UIKit

/// Words that lead somewhere, and where in their box they stand.
struct DrawnLink {
  let action: String
  let words: String
  let frame: CGRect
}

/// Words set in lines no wider than their box, with every line on its own baseline.
struct DrawnLines {
  struct Line {
    let line: CTLine
    let left: CGFloat
    let top: CGFloat
    let height: CGFloat
    let baseline: CGFloat
    let range: NSRange
  }

  private(set) var lines: [Line] = []
  private(set) var size = CGSize.zero
  let runs: [(run: DrawnRun, range: NSRange)]

  var baseline: CGFloat { lines.first?.baseline ?? 0 }

  init(_ box: DrawnBox, width: CGFloat?) {
    let text = NSMutableAttributedString()
    var runs: [(run: DrawnRun, range: NSRange)] = []
    for run in box.runs ?? [] {
      let piece = NSAttributedString(string: run.text, attributes: Self.attributes(run))
      runs.append((run, NSRange(location: text.length, length: piece.length)))
      text.append(piece)
    }
    self.runs = runs
    guard text.length > 0 else { return }
    let setter = CTTypesetterCreateWithAttributedString(text)
    let words = text.string as NSString
    var start = 0
    while start < words.length {
      let feed = words.rangeOfCharacter(from: .newlines, range: NSRange(location: start, length: words.length - start))
      let end = feed.location == NSNotFound ? words.length : feed.location
      var count = end - start
      if box.single != true, let width, count > 0 {
        count = max(1, min(count, CTTypesetterSuggestLineBreak(setter, start, Double(width) + 0.5)))
      }
      add(setter, NSRange(location: start, length: count), box, width: width, text)
      start += count
      if start == end, feed.location != NSNotFound { start += max(1, feed.length) }
    }
  }

  private mutating func add(
    _ setter: CTTypesetter, _ range: NSRange, _ box: DrawnBox, width: CGFloat?, _ text: NSAttributedString
  ) {
    var line = CTTypesetterCreateLine(setter, CFRange(location: range.location, length: max(0, range.length)))
    var rise: CGFloat = 0
    var fall: CGFloat = 0
    var gap: CGFloat = 0
    var across = CGFloat(CTLineGetTypographicBounds(line, &rise, &fall, &gap) - CTLineGetTrailingWhitespaceWidth(line))
    if range.length == 0 {
      // An empty line is as tall as the letters it would have held.
      let font = text.attribute(.font, at: min(range.location, text.length - 1), effectiveRange: nil) as? UIFont
      rise = font?.ascender ?? 0
      fall = -(font?.descender ?? 0)
      across = 0
    }
    if box.single == true, box.cut == true, let width, across > width + 0.5 {
      let looks = text.attributes(at: range.location, effectiveRange: nil)
      let mark = CTLineCreateWithAttributedString(NSAttributedString(string: "\u{2026}", attributes: looks))
      if let shorter = CTLineCreateTruncatedLine(line, Double(width), .end, mark) {
        line = shorter
        across = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
      }
    }
    let height = box.line ?? (rise + fall + gap)
    let room = max(0, (width ?? across) - across)
    let top = size.height
    let backwards = Self.isBackwards(line)
    let share: CGFloat = box.words == .center ? 0.5 : (box.words == .end) != backwards ? 1 : 0
    lines.append(Line(
      line: line, left: room * share, top: top, height: height, baseline: top + (height - rise - fall) / 2 + rise,
      range: range))
    size = CGSize(width: max(size.width, across.rounded(.up)), height: top + height)
  }

  /// A line that reads from right to left starts at the right.
  private static func isBackwards(_ line: CTLine) -> Bool {
    guard let runs = CTLineGetGlyphRuns(line) as? [CTRun], let first = runs.first else { return false }
    return CTRunGetStatus(first).contains(.rightToLeft)
  }

  // MARK: Drawing

  func draw(at origin: CGPoint, in context: CGContext) {
    context.saveGState()
    context.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
    for line in lines {
      for (run, range) in runs where run.fill != nil || run.strike == true {
        guard let span = span(range, in: line) else { continue }
        let left = origin.x + line.left + span.lowerBound
        let across = span.upperBound - span.lowerBound
        if let fill = run.fill.flatMap(VectorColor.read) {
          context.setFillColor(fill.cgColor)
          context.fill(CGRect(
            x: left, y: origin.y + line.baseline - run.size, width: across, height: run.size * 1.25))
        }
        if run.strike == true, let color = VectorColor.read(run.color) {
          context.setFillColor(color.cgColor)
          context.fill(CGRect(x: left, y: origin.y + line.baseline - run.size * 0.3, width: across,
                              height: max(1, run.size / 16)))
        }
      }
      context.textPosition = CGPoint(x: origin.x + line.left, y: origin.y + line.baseline)
      CTLineDraw(line.line, context)
    }
    context.restoreGState()
  }

  /// Where some of the words stand in a line, from its left.
  private func span(_ range: NSRange, in line: Line) -> ClosedRange<CGFloat>? {
    let shared = NSIntersectionRange(range, line.range)
    guard shared.length > 0 else { return nil }
    let from = CTLineGetOffsetForStringIndex(line.line, shared.location, nil)
    let into = CTLineGetOffsetForStringIndex(line.line, NSMaxRange(shared), nil)
    return min(from, into)...max(from, into)
  }

  // MARK: Links

  /// The link under a point of the box.
  func action(at point: CGPoint) -> String? {
    guard let line = lines.first(where: { point.y >= $0.top && point.y < $0.top + $0.height }) else { return nil }
    return runs.first { run, range in
      guard run.action != nil, let span = span(range, in: line) else { return false }
      return point.x >= line.left + span.lowerBound - 4 && point.x <= line.left + span.upperBound + 4
    }?.run.action
  }

  /// Every link with its words and where it starts.
  var links: [DrawnLink] {
    runs.compactMap { run, range in
      guard let action = run.action, let line = lines.first(where: { span(range, in: $0) != nil }),
        let span = span(range, in: line) else { return nil }
      let frame = CGRect(x: line.left + span.lowerBound, y: line.top, width: span.upperBound - span.lowerBound,
                         height: line.height)
      return DrawnLink(action: action, words: run.text, frame: frame)
    }
  }

  // MARK: Letters

  private static func attributes(_ run: DrawnRun) -> [NSAttributedString.Key: Any] {
    var looks: [NSAttributedString.Key: Any] = [
      .font: font(run),
      NSAttributedString.Key(kCTForegroundColorAttributeName as String): (VectorColor.read(run.color) ?? .black).cgColor
    ]
    if let spacing = run.spacing { looks[.kern] = spacing }
    if let rise = run.rise { looks[NSAttributedString.Key(kCTBaselineOffsetAttributeName as String)] = rise }
    if run.underline == true { looks[.underlineStyle] = NSUnderlineStyle.single.rawValue }
    return looks
  }

  private static func font(_ run: DrawnRun) -> UIFont {
    let weight: UIFont.Weight
    switch run.weight ?? 400 {
    case ..<350: weight = .light
    case ..<450: weight = .regular
    case ..<550: weight = .medium
    case ..<650: weight = .semibold
    case ..<800: weight = .bold
    default: weight = .heavy
    }
    let size = max(1, run.size)
    let plain = run.family == .mono
      ? UIFont.monospacedSystemFont(ofSize: size, weight: weight) : UIFont.systemFont(ofSize: size, weight: weight)
    var look = plain.fontDescriptor
    if run.family == .serif { look = look.withDesign(.serif) ?? look }
    if run.italic == true { look = look.withSymbolicTraits(look.symbolicTraits.union(.traitItalic)) ?? look }
    return UIFont(descriptor: look, size: size)
  }
}

/// Measures words with the system's own letters.
struct DrawnTextRuler: DrawnRuler {
  let pictures: [String: CGSize]

  func words(_ box: DrawnBox, width: CGFloat?) -> (size: CGSize, baseline: CGFloat) {
    let lines = DrawnLines(box, width: width)
    return (lines.size, lines.baseline)
  }

  func longestWord(_ box: DrawnBox) -> CGFloat {
    // Each word on its own line; a word in two looks still counts as one.
    var broken = box
    broken.single = true
    broken.cut = nil
    broken.runs = box.runs?.map { run in
      var run = run
      run.text = String(run.text.map { $0.isWhitespace ? "\n" : $0 })
      return run
    }
    return DrawnLines(broken, width: nil).size.width
  }

  func picture(_ key: String) -> CGSize? { pictures[key] }
}

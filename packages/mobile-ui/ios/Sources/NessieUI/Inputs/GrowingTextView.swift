import SwiftUI
import UIKit

/// The parts every text view of UIKit in this library shares: it is as tall as its text, stands inside a screen
/// that scrolls, and never scrolls by itself.
extension UITextView {
  static func nessieGrowing() -> UITextView {
    // TextKit 1 measures the whole text, so the height is exact however long the text is.
    let view = UITextView(usingTextLayoutManager: false)
    view.backgroundColor = .clear
    view.adjustsFontForContentSizeCategory = true
    view.isScrollEnabled = false
    view.textContainerInset = .zero
    view.textContainer.lineFragmentPadding = 0
    view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return view
  }

  func nessieSize(_ proposal: ProposedViewSize, minHeight: CGFloat = 0) -> CGSize? {
    guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
    let text = sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
    return CGSize(width: width, height: max(text.height.rounded(.up), minHeight))
  }

  /// SwiftUI keeps its text size to itself. A view of UIKit inside it knows only the device's.
  func nessieTextSize(_ size: DynamicTypeSize) {
    let category = UIContentSizeCategory(size)
    if traitCollection.preferredContentSizeCategory != category {
      traitOverrides.preferredContentSizeCategory = category
    }
  }

  /// The page around the text scrolls and does not know where the caret is. The new height is laid out first, so
  /// the last line can be scrolled to.
  func nessieRevealCaret() {
    DispatchQueue.main.async { [weak self] in
      guard let self, isFirstResponder else { return }
      window?.layoutIfNeeded()
      guard let caret = selectedTextRange?.end else { return }
      let line = caretRect(for: caret)
      guard !line.isNull, !line.isInfinite else { return }
      var parent = superview
      while let next = parent, !(next is UIScrollView) { parent = next.superview }
      guard let page = parent as? UIScrollView else { return }
      page.scrollRectToVisible(convert(line.insetBy(dx: 0, dy: -NessieSpace.s16), to: page), animated: true)
    }
  }
}

/// What a person changed in a text view, in the characters it showed before.
struct TextEdit: Equatable {
  var range: NSRange
  var text: String

  /// `typed` is what the keyboard said it would do. It counts when it leads to the new text, because text that
  /// repeats itself does not show which of its parts was changed.
  init(from old: String, to new: String, typed: TextEdit? = nil) {
    if let typed, NSMaxRange(typed.range) <= (old as NSString).length,
      (old as NSString).replacingCharacters(in: typed.range, with: typed.text) == new {
      self = typed
      return
    }
    // Work in characters first so an IME composition or emoji never splits a UTF-16 surrogate.
    let same = zip(old, new).prefix { $0 == $1 }.count
    let oldTail = old.dropFirst(same), newTail = new.dropFirst(same)
    let end = zip(oldTail.reversed(), newTail.reversed()).prefix { $0 == $1 }.count
    range = NSRange(location: old.prefix(same).utf16.count, length: oldTail.dropLast(end).utf16.count)
    text = String(newTail.dropLast(end))
  }

  init(range: NSRange, text: String) {
    self.range = range
    self.text = text
  }
}

extension NessieTextStyle {
  /// The font of this role for a view of UIKit, at the reader's text size.
  func uiFont(_ size: DynamicTypeSize, bold: Bool = false, italic: Bool = false, code: Bool = false) -> UIFont {
    let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
    let points = UIFont.preferredFont(forTextStyle: system.style, compatibleWith: traits).pointSize
    let weight = bold ? UIFont.Weight.bold : system.weight
    let font = code || self == .mono
      ? UIFont.monospacedSystemFont(ofSize: points, weight: weight) : UIFont.systemFont(ofSize: points, weight: weight)
    guard italic, let slanted = font.fontDescriptor.withSymbolicTraits(
      font.fontDescriptor.symbolicTraits.union(.traitItalic)) else { return font }
    return UIFont(descriptor: slanted, size: points)
  }
}

extension Array where Element == NessieRichRun {
  var words: String { map(\.text).joined() }

  /// The runs as a view of UIKit draws them. A link looks like one; whether it opens is the view's own matter.
  func attributed(
    _ style: NessieTextStyle, palette: NessiePalette, size: DynamicTypeSize
  ) -> NSMutableAttributedString {
    let result = NSMutableAttributedString()
    for run in self {
      var values: [NSAttributedString.Key: Any] = [
        .font: style.uiFont(size, bold: run.bold, italic: run.italic, code: run.code),
        .foregroundColor: UIColor(run.target == nil && !run.isHighlighted ? palette.ink : palette.link)
      ]
      if run.underline || run.target != nil { values[.underlineStyle] = NSUnderlineStyle.single.rawValue }
      if run.strike { values[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
      if run.code { values[.backgroundColor] = UIColor(palette.surfaceRaised) }
      if run.isHighlighted { values[.backgroundColor] = UIColor(palette.accentSoft) }
      result.append(NSAttributedString(string: run.text, attributes: values))
    }
    return result
  }
}

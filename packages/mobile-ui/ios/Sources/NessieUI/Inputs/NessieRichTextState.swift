import SwiftUI
import UIKit

/// What a rich text editor and the `NessieRichTextBar` that formats it share: the text, its selection
/// and whether it is being edited. A screen that shows the bar owns one and passes it to both.
@MainActor public final class NessieRichTextState: NSObject, ObservableObject, UITextViewDelegate {
  /// The text has the caret. Show the bar while this is true.
  @Published public private(set) var isFocused = false
  @Published var pending = ""
  @Published var linking = false
  @Published var href = ""
  weak var view: UITextView?
  var save: ((String) -> Void)?
  var model = NessieRichMarkdown("")
  private var ink = Color(uiColor: .label)
  private var requestedSelection: NSRange?
  private var applying = false
  private var keyboardEdit: (range: NSRange, text: String)?

  func bind(_ text: String, to view: UITextView, ink: Color) {
    self.view = view
    let recolored = ink != self.ink
    self.ink = ink
    if view.markedTextRange == nil && (recolored || text != model.source as String) { display(text) }
  }

  private func display(_ source: String, range: NSRange? = nil) {
    guard let view else { return }
    let selection = range ?? model.sourceRange(view.selectedRange)
    let next = NessieRichMarkdown(source, ink: UIColor(ink))
    applying = true
    keyboardEdit = nil
    model = next
    view.attributedText = next.rendered
    let lower = next.displayOffset(selection.location)
    let upper = next.displayOffset(NSMaxRange(selection))
    view.selectedRange = NSRange(location: lower, length: max(0, upper - lower))
    applying = false
  }

  public func textViewDidBeginEditing(_ textView: UITextView) {
    isFocused = true
    revealCaret()
  }

  public func textViewDidEndEditing(_ textView: UITextView) { isFocused = false }

  public func textViewDidChangeSelection(_ textView: UITextView) {
    if !applying { revealCaret() }
  }

  /// The text is as tall as what is written, so the page around it scrolls, and the page does not know
  /// where the caret is. The new height is laid out first, so the last line can be scrolled to.
  func revealCaret() {
    DispatchQueue.main.async { [weak self] in
      guard let view = self?.view, view.isFirstResponder else { return }
      view.window?.layoutIfNeeded()
      guard let caret = view.selectedTextRange?.end else { return }
      let line = view.caretRect(for: caret)
      guard !line.isNull, !line.isInfinite else { return }
      var parent = view.superview
      while let next = parent, !(next is UIScrollView) { parent = next.superview }
      guard let page = parent as? UIScrollView else { return }
      page.scrollRectToVisible(view.convert(line.insetBy(dx: 0, dy: -NessieSpace.s16), to: page), animated: true)
    }
  }

  public func textView(
    _ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String
  ) -> Bool {
    keyboardEdit = (range, text)
    return true
  }

  public func textViewDidChange(_ textView: UITextView) {
    guard !applying, textView.markedTextRange == nil else { return }
    let old = model.rendered.string, new = textView.text ?? ""
    if old == new { return }
    // Work in characters first so an IME composition or emoji never splits a UTF-16 surrogate.
    let same = zip(old, new).prefix { $0 == $1 }.count
    let oldTail = old.dropFirst(same), newTail = new.dropFirst(same)
    let end = zip(oldTail.reversed(), newTail.reversed()).prefix { $0 == $1 }.count
    var visibleEdit = NSRange(location: old.prefix(same).utf16.count, length: oldTail.dropLast(end).utf16.count)
    var input = String(newTail.dropLast(end))
    if let edit = keyboardEdit, NSMaxRange(edit.range) <= (old as NSString).length,
      (old as NSString).replacingCharacters(in: edit.range, with: edit.text) == new {
      visibleEdit = edit.range; input = edit.text
    }
    let change = model.literalEdit(visibleEdit, input: input, marker: markers(pending))
    if !input.isEmpty { pending = "" }
    replace(change.range, with: change.text, selection: NSRange(location: change.caret, length: 0))
  }

  /// Applies a command to the selection. A link asks for its address first.
  func choose(_ command: NessieRichTextCommand) {
    guard command == .link else { return apply(command.key) }
    requestedSelection = view?.selectedRange
    href = linkDestination
    linking = true
  }

  var linkDestination: String {
    guard let view, let span = enclosing("link", model.sourceRange(view.selectedRange)) else { return "" }
    let start = NSMaxRange(span.content) + 2
    return model.source.substring(with: NSRange(location: start, length: max(0, NSMaxRange(span.outer) - start - 1)))
      .trimmingCharacters(in: CharacterSet(charactersIn: "<>"))
  }
  func allowed(_ href: String) -> Bool {
    if href.isEmpty {
      guard let view else { return false }
      return enclosing("link", model.sourceRange(requestedSelection ?? view.selectedRange)) != nil
    }
    return NessieRichMarkdown.link(href) != nil
  }
  private func markers(_ kind: String) -> String? {
    switch kind {
    case "bold": return "**"
    case "italic": return "*"
    case "inlineCode": return "\u{0060}"
    default: return nil
    }
  }
  private func enclosing(_ kind: String, _ range: NSRange) -> NessieRichMarkdown.Span? {
    model.spans.first {
      $0.type == kind && $0.content.location <= range.location && NSMaxRange($0.content) >= NSMaxRange(range)
    }
  }
  func applyLink() {
    let destination = href
    linking = false
    apply("link", href: destination)
  }

  func apply(_ kind: String, href: String = "") {
    guard let view, view.markedTextRange == nil else { return }
    let chosen = kind == "link" ? requestedSelection ?? view.selectedRange : view.selectedRange
    requestedSelection = nil
    let range = model.sourceRange(chosen)
    let selected = model.source.substring(with: range)
    if kind == "link" {
      let existing = enclosing(kind, range)
      let caption = existing.map { model.source.substring(with: $0.content) } ?? (selected.isEmpty ? href : selected)
      let target = href.contains("(") || href.contains(")") ? "<" + href + ">" : href
      let markup = href.isEmpty ? caption : "[" + caption + "](" + target + ")"
      replace(existing?.outer ?? range, with: markup)
    } else if let existing = enclosing(kind, range) {
      let content = model.source.substring(with: existing.content)
      let selection = NSRange(location: existing.outer.location, length: content.utf16.count)
      replace(existing.outer, with: content, selection: selection)
    } else if let delimiter = markers(kind) {
      if selected.isEmpty {
        pending = pending == kind ? "" : kind
      } else {
        replace(range, with: delimiter + selected + delimiter,
          selection: NSRange(location: range.location + delimiter.utf16.count, length: range.length))
      }
    } else {
      applyBlock(kind, range: range)
    }
    view.becomeFirstResponder()
  }

  private func blockStyle(_ kind: String) -> (pattern: String, prefix: (Int) -> String) {
    switch kind {
    case "h2": return ("^## ", { _ in "## " })
    case "h3": return ("^### ", { _ in "### " })
    case "quote": return ("^> ", { _ in "> " })
    case "numberedList": return (#"^\d+\. "#, { "\($0 + 1). " })
    default: return (#"^[-*+] "#, { _ in "- " })
    }
  }

  private func applyBlock(_ kind: String, range: NSRange) {
    let block = model.source.lineRange(for: range)
    let text = model.source.substring(with: block)
    let finalBreak = text.hasSuffix("\n")
    let content = finalBreak ? String(text.dropLast()) : text
    let result: String
    if kind == "codeBlock" {
      let fence = String(repeating: "\u{0060}", count: 3)
      result = fence + "\n" + content + "\n" + fence
    } else {
      let lines = content.components(separatedBy: "\n")
      let style = blockStyle(kind)
      let remove = lines.allSatisfy { $0.range(of: style.pattern, options: .regularExpression) != nil }
      result = lines.enumerated().map { index, line in
        let bare = line.replacingOccurrences(of: #"^(#{1,6}|>|[-*+]|\d+\.) "#, with: "", options: .regularExpression)
        return remove ? bare : style.prefix(index) + bare
      }.joined(separator: "\n")
    }
    let caret = block.location + (kind == "codeBlock" ? 4 + content.utf16.count : result.utf16.count)
    replace(block, with: result + (finalBreak ? "\n" : ""), selection: NSRange(location: caret, length: 0))
  }

  private func replace(_ range: NSRange, with replacement: String, selection: NSRange? = nil) {
    let source = model.source.replacingCharacters(in: range, with: replacement)
    display(source, range: selection ?? NSRange(location: range.location + replacement.utf16.count, length: 0))
    save?(source)
  }
}

/// A text view as tall as its text, in a field or on a page. It never scrolls by itself.
struct RichTextView: UIViewRepresentable {
  @Binding var words: String
  let editor: NessieRichTextState
  let title: String
  let minHeight: CGFloat

  func makeUIView(context: Context) -> UITextView {
    // TextKit 1 measures the whole text, so the height is exact however long the text is.
    let view = UITextView(usingTextLayoutManager: false)
    view.backgroundColor = .clear
    view.font = .preferredFont(forTextStyle: .body)
    view.adjustsFontForContentSizeCategory = true
    view.isScrollEnabled = false
    view.textContainerInset = .zero
    view.textContainer.lineFragmentPadding = 0
    view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    view.delegate = editor
    view.accessibilityLabel = title
    return view
  }

  func updateUIView(_ view: UITextView, context: Context) {
    let binding = _words
    editor.save = { binding.wrappedValue = $0 }
    editor.bind(words, to: view, ink: context.environment.nessiePalette.ink)
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
    guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
    let text = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
    return CGSize(width: width, height: max(text.height.rounded(.up), minHeight))
  }

  static func dismantleUIView(_ view: UITextView, coordinator: ()) {
    (view.delegate as? NessieRichTextState)?.save = nil
    view.delegate = nil
  }
}

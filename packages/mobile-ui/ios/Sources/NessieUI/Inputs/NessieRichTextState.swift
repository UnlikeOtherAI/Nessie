import SwiftUI
import UIKit

/// What a rich text editor and the `NessieRichTextBar` that formats it share: the text, its selection
/// and whether it is being edited. A screen that shows the bar owns one and passes it to both.
@MainActor public final class NessieRichTextState: NSObject, ObservableObject, UITextViewDelegate {
  /// The text has the caret. Show the bar while this is true.
  @Published public private(set) var isFocused = false
  /// The command that was chosen with no words selected. It turns that format round for what is typed next.
  @Published var pending = ""
  @Published private var active: Set<String> = []
  @Published var linking = false
  @Published var href = ""
  weak var view: UITextView?
  var save: ((String) -> Void)?
  var model = NessieRichMarkdown("")
  private var ink = Color(uiColor: .label)
  private var size: DynamicTypeSize?
  private var requestedSelection: NSRange?
  private var applying = false
  private var keyboardEdit: TextEdit?

  func bind(_ text: String, to view: UITextView, ink: Color, size: DynamicTypeSize) {
    self.view = view
    view.nessieTextSize(size)
    guard view.markedTextRange == nil else { return }
    let restyled = ink != self.ink || size != self.size
    self.ink = ink
    self.size = size
    if restyled || text != model.source as String { display(text) }
  }

  private func display(_ source: String, range: NSRange? = nil) {
    guard let view else { return }
    let selection = range ?? model.sourceRange(view.selectedRange)
    let next = NessieRichMarkdown(source, ink: UIColor(ink), size: size)
    applying = true
    keyboardEdit = nil
    model = next
    view.attributedText = next.rendered
    let lower = next.displayOffset(selection.location)
    let upper = next.displayOffset(NSMaxRange(selection))
    view.selectedRange = NSRange(location: lower, length: max(0, upper - lower))
    applying = false
    showActive()
  }

  func isActive(_ command: NessieRichTextCommand) -> Bool {
    active.contains(command.key) != (pending == command.key)
  }

  private func showActive() {
    let kinds = view.map { model.active($0.selectedRange) } ?? []
    if kinds != active { active = kinds }
  }

  public func textViewDidBeginEditing(_ textView: UITextView) {
    isFocused = true
    revealCaret()
  }

  public func textViewDidEndEditing(_ textView: UITextView) { isFocused = false }

  public func textViewDidChangeSelection(_ textView: UITextView) {
    guard !applying else { return }
    // Typing moves the caret too, but its text is not in the model yet.
    if textView.text == model.rendered.string {
      showActive()
    }
    revealCaret()
  }

  func revealCaret() { view?.nessieRevealCaret() }

  public func textView(
    _ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String
  ) -> Bool {
    keyboardEdit = TextEdit(range: range, text: text)
    return true
  }

  public func textViewDidChange(_ textView: UITextView) {
    guard !applying, textView.markedTextRange == nil else { return }
    let old = model.rendered.string, new = textView.text ?? ""
    if old == new { return }
    let edit = TextEdit(from: old, to: new, typed: keyboardEdit)
    let change = model.literalEdit(edit.range, input: edit.text, marker: NessieRichMarkdown.markers[pending])
    if !edit.text.isEmpty {
      pending = NessieRichMarkdown.markers.first { $0.value == change.continues }?.key ?? ""
    }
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
    view.map { model.linkDestination($0.selectedRange) } ?? ""
  }
  func allowed(_ href: String) -> Bool {
    if !href.isEmpty { return NessieRichMarkdown.link(href) != nil }
    guard let view else { return false }
    return model.enclosing("link", model.sourceRange(requestedSelection ?? view.selectedRange)) != nil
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
    if let edit = model.apply(kind, chosen, href: href) {
      pending = ""
      display(edit.source, range: edit.selection)
      save?(edit.source)
    } else if NessieRichMarkdown.markers[kind] != nil, chosen.length == 0 {
      pending = pending == kind ? "" : kind
    }
    view.becomeFirstResponder()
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
    let view = UITextView.nessieGrowing()
    view.font = .preferredFont(forTextStyle: .body)
    view.delegate = editor
    view.accessibilityLabel = title
    return view
  }

  func updateUIView(_ view: UITextView, context: Context) {
    let binding = _words
    editor.save = { binding.wrappedValue = $0 }
    editor.bind(
      words, to: view, ink: context.environment.nessiePalette.ink, size: context.environment.dynamicTypeSize)
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
    uiView.nessieSize(proposal, minHeight: minHeight)
  }

  static func dismantleUIView(_ view: UITextView, coordinator: ()) {
    (view.delegate as? NessieRichTextState)?.save = nil
    view.delegate = nil
  }
}

import SwiftUI
import UIKit

/// Several lines of text in which single words are bold, struck through, a link and so on, as tall as what is
/// written. The host keeps the text in its own form: it gets every change as the characters that were replaced and
/// what took their place, applies it, sets `selection` to where the caret then stands, and passes the new `runs`.
/// So everything a person did not touch stays exactly as it was. Put a `NessieFormatBar` above it.
public struct NessieStyledTextArea: View {
  @State private var focused = false
  @Binding private var selection: NSRange
  private let placeholder: String
  private let runs: [NessieRichRun]
  private let takesFocus: Bool
  private let onEdit: (NSRange, String) -> Void

  /// Ranges count UTF-16 units of the runs' text. `takesFocus` puts the caret in the field when it appears.
  public init(
    _ placeholder: String, runs: [NessieRichRun], selection: Binding<NSRange>, takesFocus: Bool = false,
    onEdit: @escaping (NSRange, String) -> Void
  ) {
    self.placeholder = placeholder
    self.runs = runs
    self._selection = selection
    self.takesFocus = takesFocus
    self.onEdit = onEdit
  }

  public var body: some View {
    StyledTextView(
      placeholder: placeholder, runs: runs, selection: $selection, focused: $focused, takesFocus: takesFocus,
      onEdit: onEdit)
      .overlay(alignment: .topLeading) {
        if runs.words.isEmpty {
          Text(placeholder).nessieText(.body, .inkSubtle).allowsHitTesting(false).accessibilityHidden(true)
        }
      }
      .padding(.vertical, NessieSpace.s12)
      .modifier(NessieFieldChrome(focused: focused, hasError: false))
  }
}

/// Everything the look of a text depends on.
struct StyledText: Equatable {
  var runs: [NessieRichRun]
  var style = NessieTextStyle.body
  var palette: NessiePalette
  var size: DynamicTypeSize
}

extension UITextView {
  func nessieShow(_ text: StyledText) {
    attributedText = text.runs.attributed(text.style, palette: text.palette, size: text.size)
    // An empty text has no font of its own, and the caret takes its height from it.
    if !hasText { font = text.style.uiFont(text.size) }
  }
}

private struct StyledTextView: UIViewRepresentable {
  let placeholder: String
  let runs: [NessieRichRun]
  @Binding var selection: NSRange
  @Binding var focused: Bool
  let takesFocus: Bool
  let onEdit: (NSRange, String) -> Void

  func makeCoordinator() -> Coordinator { Coordinator(self) }

  func makeUIView(context: Context) -> UITextView {
    let view = UITextView.nessieGrowing()
    view.delegate = context.coordinator
    view.accessibilityLabel = placeholder
    if takesFocus {
      DispatchQueue.main.async { [weak view] in view?.becomeFirstResponder() }
    }
    return view
  }

  func updateUIView(_ view: UITextView, context: Context) {
    context.coordinator.parent = self
    view.nessieTextSize(context.environment.dynamicTypeSize)
    // An IME is still composing a word. Its text reaches the host when it is finished.
    guard view.markedTextRange == nil else { return }
    context.coordinator.show(
      StyledText(runs: runs, palette: context.environment.nessiePalette, size: context.environment.dynamicTypeSize),
      selection, in: view)
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
    uiView.nessieSize(proposal)
  }

  static func dismantleUIView(_ view: UITextView, coordinator: Coordinator) { view.delegate = nil }

  @MainActor final class Coordinator: NSObject, UITextViewDelegate {
    var parent: StyledTextView
    private var shown = ""
    private var drawn: StyledText?
    private var showing = false
    private var typed: TextEdit?

    init(_ parent: StyledTextView) { self.parent = parent }

    func show(_ text: StyledText, _ selection: NSRange, in view: UITextView) {
      showing = true
      defer { showing = false }
      shown = text.runs.words
      if text != drawn || view.text != shown { view.nessieShow(text) }
      drawn = text
      typed = nil
      let length = (shown as NSString).length
      let start = min(max(0, selection.location), length)
      let wanted = NSRange(location: start, length: min(max(0, selection.length), length - start))
      if view.selectedRange != wanted { view.selectedRange = wanted }
    }

    func textViewDidBeginEditing(_ textView: UITextView) {
      parent.focused = true
      textView.nessieRevealCaret()
    }

    func textViewDidEndEditing(_ textView: UITextView) { parent.focused = false }

    func textViewDidChangeSelection(_ textView: UITextView) {
      guard !showing else { return }
      // Typing moves the caret too, but the host has not seen its text yet.
      if textView.markedTextRange == nil, textView.text == shown, parent.selection != textView.selectedRange {
        parent.selection = textView.selectedRange
      }
      textView.nessieRevealCaret()
    }

    func textView(
      _ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String
    ) -> Bool {
      typed = TextEdit(range: range, text: text)
      return true
    }

    func textViewDidChange(_ textView: UITextView) {
      let new = textView.text ?? ""
      guard !showing, textView.markedTextRange == nil, new != shown else { return }
      let edit = TextEdit(from: shown, to: new, typed: typed)
      typed = nil
      shown = new
      parent.onEdit(edit.range, edit.text)
    }
  }
}

import SwiftUI
import UIKit

public enum NessieRichTextCommand: String, CaseIterable {
  case bold, italic, heading2, heading3, bulletList, numberedList, quote, inlineCode, codeBlock, link

  fileprivate var symbol: String {
    switch self {
    case .bold: "bold"
    case .italic: "italic"
    case .heading2, .heading3: ""
    case .bulletList: "list.bullet"
    case .numberedList: "list.number"
    case .quote: "text.quote"
    case .inlineCode: "chevron.left.forwardslash.chevron.right"
    case .codeBlock: "curlybraces"
    case .link: "link"
    }
  }

  fileprivate var key: String {
    switch self {
    case .heading2: "h2"
    case .heading3: "h3"
    default: rawValue
    }
  }
}

public struct NessieRichTextLabels {
  let command: (NessieRichTextCommand) -> String
  let linkURL: String
  let save: String
  let cancel: String

  public init(command: @escaping (NessieRichTextCommand) -> String, linkURL: String, save: String, cancel: String) {
    self.command = command
    self.linkURL = linkURL
    self.save = save
    self.cancel = cancel
  }
}

/// Edits the stored email Markdown using the native text selection.
public struct NessieRichTextEditor: View {
  public init(_ title: String, text: Binding<String>, labels: NessieRichTextLabels) {
    self.title = title
    self._words = text
    self.labels = labels
  }

  @Binding var words: String
  let title: String
  let labels: NessieRichTextLabels
  @StateObject private var controller = RichTextFormatting()
  @State private var link = ""
  @State private var linking = false
  public var body: some View {
    NessieFormField(title) {
      ScrollView(.horizontal) {
        HStack(spacing: NessieSpace.s4) {
          ForEach(NessieRichTextCommand.allCases, id: \.self) { command in
            Button {
              if command == .link {
                controller.rememberSelection()
                link = controller.linkDestination
                linking = true
              } else {
                controller.apply(command.key)
              }
            } label: {
              if command == .heading2 || command == .heading3 {
                Text(command.key.uppercased()).font(.headline)
              } else {
                Image(systemName: command.symbol)
              }
            }
            .accessibilityLabel(labels.command(command))
            .accessibilityAddTraits(controller.pending == command.key ? .isSelected : [])
            .buttonStyle(.bordered)
            .tint(controller.pending == command.key ? Color.accentColor : Color.secondary)
          }
        }
      }
      if linking {
        TextField(labels.linkURL, text: $link).keyboardType(.URL).textInputAutocapitalization(.never)
        HStack {
          Button(labels.save) { controller.apply("link", href: link); linking = false }
            .disabled(!controller.allowed(link))
          Button(labels.cancel) { linking = false }
        }
      }
      RichTextView(words: $words, editor: controller, title: title).frame(minHeight: 140, maxHeight: 320)
    }
  }
}

@MainActor private final class RichTextFormatting: NSObject, ObservableObject, UITextViewDelegate {
  weak var view: UITextView?
  var save: ((String) -> Void)?
  var model = NessieRichMarkdown("")
  @Published var pending = ""
  private var requestedSelection: NSRange?
  private var applying = false
  private var keyboardEdit: (range: NSRange, text: String)?

  func bind(_ text: String, to view: UITextView) {
    self.view = view
    if view.markedTextRange == nil && text != model.source as String { display(text) }
  }

  private func display(_ source: String, range: NSRange? = nil) {
    guard let view else { return }
    let selection = range ?? model.sourceRange(view.selectedRange)
    let next = NessieRichMarkdown(source)
    applying = true
    keyboardEdit = nil
    model = next
    view.attributedText = next.rendered
    let lower = next.displayOffset(selection.location)
    let upper = next.displayOffset(NSMaxRange(selection))
    view.selectedRange = NSRange(location: lower, length: max(0, upper - lower))
    applying = false
  }

  func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
    keyboardEdit = (range, text)
    return true
  }

  func textViewDidChange(_ textView: UITextView) {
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

  func rememberSelection() { requestedSelection = view?.selectedRange }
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
      let pattern: String
      switch kind {
      case "h2": pattern = "^## "
      case "h3": pattern = "^### "
      case "quote": pattern = "^> "
      case "numberedList": pattern = #"^\d+\. "#
      default: pattern = #"^[-*+] "#
      }
      let remove = lines.allSatisfy { $0.range(of: pattern, options: .regularExpression) != nil }
      result = lines.enumerated().map { index, line in
        let bare = line.replacingOccurrences(of: #"^(#{1,6}|>|[-*+]|\d+\.) "#, with: "", options: .regularExpression)
        if remove { return bare }
        let prefix: String
        switch kind {
        case "h2": prefix = "## "
        case "h3": prefix = "### "
        case "quote": prefix = "> "
        case "numberedList": prefix = "\(index + 1). "
        default: prefix = "- "
        }
        return prefix + bare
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

private struct RichTextView: UIViewRepresentable {
  @Binding var words: String
  let editor: RichTextFormatting
  let title: String
  func makeUIView(context: Context) -> UITextView {
    let view = UITextView()
    view.backgroundColor = .clear
    view.font = .preferredFont(forTextStyle: .body)
    view.adjustsFontForContentSizeCategory = true
    view.isScrollEnabled = true
    view.delegate = editor
    view.accessibilityLabel = title
    return view
  }
  func updateUIView(_ view: UITextView, context: Context) {
    let binding = _words
    editor.save = { binding.wrappedValue = $0 }
    editor.bind(words, to: view)
  }
  static func dismantleUIView(_ view: UITextView, coordinator: ()) {
    (view.delegate as? RichTextFormatting)?.save = nil
    view.delegate = nil
  }
}

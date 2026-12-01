import SwiftUI
import UIKit

struct ReachReadEmail: View {
  let api: ChatAPI
  let words: String
  var body: some View {
    Text(AttributedString(ReachMarkdown(words).rendered)).textSelection(.enabled)
    ReachPictures(api: api, words: .constant(words), editable: false)
  }
}

struct ReachRichEditor: View {
  @Binding var words: String
  let title: String
  @StateObject private var controller = ReachFormatting()
  @State private var link = ""
  @State private var linking = false
  var body: some View {
    VStack(alignment: .leading) {
      Text(title).font(.caption).foregroundStyle(.secondary)
      ScrollView(.horizontal) {
        HStack {
          ForEach(ReachFormatting.commands, id: \.key) { command in
            let label = command.key == "h2" || command.key == "h3" ?
              reachText("f.heading", ["level": String(command.key.suffix(1))]) : reachText("f." + command.key)
            Button {
              if command.key == "link" {
                controller.rememberSelection()
                link = controller.linkDestination
                linking = true
              } else { controller.apply(command.key) }
            } label: {
              if command.key == "h2" || command.key == "h3" { Text(command.key.uppercased()).font(.headline) }
              else { Image(systemName: command.symbol) }
            }.accessibilityLabel(label).buttonStyle(.bordered)
              .tint(controller.pending == command.key ? Color.accentColor : Color.secondary)
          }
        }
      }
      if linking {
        TextField(reachText("f.linkUrl"), text: $link).keyboardType(.URL).textInputAutocapitalization(.never)
        HStack {
          Button(reachText("t.variant.save")) { controller.apply("link", href: link); linking = false }
            .disabled(!controller.allowed(link))
          Button(reachText("r.actions.cancel")) { linking = false }
        }
      }
      ReachTextView(words: $words, editor: controller, title: title).frame(minHeight: 140, maxHeight: 320)
    }
  }
}

@MainActor private final class ReachFormatting: NSObject, ObservableObject, UITextViewDelegate {
  struct Command { let key: String; let symbol: String }
  static let commands = [
    Command(key: "bold", symbol: "bold"), Command(key: "italic", symbol: "italic"),
    Command(key: "h2", symbol: ""), Command(key: "h3", symbol: ""),
    Command(key: "bulletList", symbol: "list.bullet"), Command(key: "numberedList", symbol: "list.number"),
    Command(key: "quote", symbol: "text.quote"), Command(key: "inlineCode", symbol: "chevron.left.forwardslash.chevron.right"),
    Command(key: "codeBlock", symbol: "curlybraces"), Command(key: "link", symbol: "link")
  ]
  weak var view: UITextView?
  var save: ((String) -> Void)?
  var model = ReachMarkdown("")
  @Published var pending = ""
  private var requestedSelection: NSRange?
  private var applying = false

  func bind(_ text: String, to view: UITextView) {
    self.view = view
    if view.markedTextRange == nil && text != model.source as String { display(text) }
  }

  private func display(_ source: String, range: NSRange? = nil) {
    guard let view else { return }
    let selection = range ?? model.sourceRange(view.selectedRange)
    let next = ReachMarkdown(source)
    applying = true
    model = next
    view.attributedText = next.rendered
    let lo = next.displayOffset(selection.location), hi = next.displayOffset(NSMaxRange(selection))
    view.selectedRange = NSRange(location: lo, length: max(0, hi - lo))
    applying = false
  }

  func textViewDidChange(_ textView: UITextView) {
    guard !applying, textView.markedTextRange == nil else { return }
    let old = model.rendered.string, new = textView.text ?? ""
    if old == new { return }
    // Work in characters first so an IME composition or emoji never splits a UTF-16 surrogate.
    let same = zip(old, new).prefix { $0 == $1 }.count
    let oldTail = old.dropFirst(same), newTail = new.dropFirst(same)
    let end = zip(oldTail.reversed(), newTail.reversed()).prefix { $0 == $1 }.count
    let visibleEdit = NSRange(location: old.prefix(same).utf16.count, length: oldTail.dropLast(end).utf16.count)
    var replacement = String(newTail.dropLast(end))
    var sourceEdit = model.sourceRange(visibleEdit)
    if replacement.isEmpty {
      // Removing all the text of a link or emphasis removes its delimiters and target as well.
      for span in model.spans where sourceEdit.location <= span.content.location &&
        NSMaxRange(sourceEdit) >= NSMaxRange(span.content) {
        sourceEdit = NSUnionRange(sourceEdit, span.outer)
      }
    }
    var caret = sourceEdit.location + replacement.utf16.count
    if !pending.isEmpty && !replacement.isEmpty, let wrap = markers(pending) {
      replacement = wrap + replacement + wrap
      caret += wrap.utf16.count
      pending = ""
    }
    replace(sourceEdit, with: replacement, selection: NSRange(location: caret, length: 0))
  }

  func rememberSelection() { requestedSelection = view?.selectedRange }
  var linkDestination: String {
    guard let view, let span = enclosing("link", model.sourceRange(view.selectedRange)) else { return "" }
    let start = NSMaxRange(span.content) + 2
    return model.source.substring(with: NSRange(location: start, length: max(0, NSMaxRange(span.outer) - start - 1)))
      .trimmingCharacters(in: CharacterSet(charactersIn: "<>"))
  }
  func allowed(_ href: String) -> Bool {
    if href.isEmpty { return !linkDestination.isEmpty }
    guard !href.contains(where: { $0.isWhitespace || "<>\\".contains($0) }) else { return false }
    if href.hasPrefix("/") { return !href.hasPrefix("//") }
    guard let url = URL(string: href), let scheme = url.scheme?.lowercased() else { return false }
    return ["http", "https", "mailto", "tel"].contains(scheme)
  }
  private func markers(_ kind: String) -> String? {
    switch kind {
    case "bold": return "**"
    case "italic": return "*"
    case "inlineCode": return "\u{0060}"
    default: return nil
    }
  }
  private func enclosing(_ kind: String, _ range: NSRange) -> ReachMarkdown.Span? {
    model.spans.first { $0.type == kind && $0.content.location <= range.location && NSMaxRange($0.content) >= NSMaxRange(range) }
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
      replace(existing.outer, with: content, selection: NSRange(location: existing.outer.location, length: content.utf16.count))
    } else if let delimiter = markers(kind) {
      if selected.isEmpty { pending = pending == kind ? "" : kind }
      else {
        replace(range, with: delimiter + selected + delimiter,
          selection: NSRange(location: range.location + delimiter.utf16.count, length: range.length))
      }
    } else {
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
        result = lines.enumerated().map { i, line in
          let bare = line.replacingOccurrences(of: #"^(#{1,6}|>|[-*+]|\d+\.) "#, with: "", options: .regularExpression)
          if remove { return bare }
          let prefix: String
          switch kind {
          case "h2": prefix = "## "
          case "h3": prefix = "### "
          case "quote": prefix = "> "
          case "numberedList": prefix = "\(i + 1). "
          default: prefix = "- "
          }
          return prefix + bare
        }.joined(separator: "\n")
      }
      replace(block, with: result + (finalBreak ? "\n" : ""),
        selection: NSRange(location: block.location + (kind == "codeBlock" ? 4 + content.utf16.count : result.utf16.count), length: 0))
    }
    view.becomeFirstResponder()
  }
  private func replace(_ range: NSRange, with replacement: String, selection: NSRange? = nil) {
    let source = model.source.replacingCharacters(in: range, with: replacement)
    display(source, range: selection ?? NSRange(location: range.location + replacement.utf16.count, length: 0))
    save?(source)
  }
}

private struct ReachTextView: UIViewRepresentable {
  @Binding var words: String
  let editor: ReachFormatting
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
    (view.delegate as? ReachFormatting)?.save = nil
    view.delegate = nil
  }
}

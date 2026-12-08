import SwiftUI

/// The SMTP provider accepts Markdown. Work in UTF-16 ranges so selection also covers emoji and composed names.
struct ClientsMailEditor: View {
  @Binding var text: String
  @State private var selection = NSRange(location: 0, length: 0)
  @State private var link = ""
  @State private var linking = false

  var body: some View {
    VStack(alignment: .leading) {
      HStack {
        Text(mailText("compose.message")).font(.caption).foregroundStyle(.secondary)
        Spacer()
        Menu {
          Button(mailText("fmt.bold")) { wrap("**", "**") }
          Button(mailText("fmt.italic")) { wrap("*", "*") }
          Button(mailText("heading2")) { prefixLines("## ") }
          Button(mailText("heading3")) { prefixLines("### ") }
          Button(mailText("fmt.bulletList")) { prefixLines("- ") }
          Button(mailText("fmt.numberedList")) { prefixLines("1. ") }
          Button(mailText("fmt.quote")) { prefixLines("> ") }
          Button(mailText("fmt.inlineCode")) { wrap("\u{60}", "\u{60}") }
          Button(mailText("fmt.codeBlock")) { wrap("\n\u{60}\u{60}\u{60}\n", "\n\u{60}\u{60}\u{60}\n") }
          Button(mailText("fmt.link")) { link = ""; linking = true }
        } label: { Label(mailText("fmt.label"), systemImage: "textformat").labelStyle(.iconOnly) }
      }
      MailSelectionEditor(text: $text, selection: $selection).frame(minHeight: 135)
    }
    .alert(mailText("fmt.link"), isPresented: $linking) {
      TextField(mailText("fmt.linkUrl"), text: $link).keyboardType(.URL)
        .autocorrectionDisabled().textInputAutocapitalization(.never)
      Button(mailText("setup.cancel"), role: .cancel) {}
      Button(mailText("media.add")) {
        let escaped = link.trimmingCharacters(in: .whitespacesAndNewlines)
          .replacingOccurrences(of: "(", with: "%28").replacingOccurrences(of: ")", with: "%29")
        if range.length == 0 {
          let selected = range
          let replacement = "<" + escaped + ">"
          text = (text as NSString).replacingCharacters(in: selected, with: replacement)
          selection = NSRange(location: selected.location + (replacement as NSString).length, length: 0)
        } else { wrap("[", "](" + escaped + ")") }
      }.disabled(!validLink)
    }
  }
  private var validLink: Bool {
    guard let url = URL(string: link.trimmingCharacters(in: .whitespacesAndNewlines)) else { return false }
    return ["https", "http", "mailto"].contains(url.scheme?.lowercased() ?? "")
  }
  private var range: NSRange {
    let length = (text as NSString).length
    let start = min(selection.location, length)
    return NSRange(location: start, length: min(selection.length, length - start))
  }
  private func wrap(_ left: String, _ right: String) {
    let selected = range
    let source = text as NSString
    let inner = source.substring(with: selected)
    let leftCount = (left as NSString).length, rightCount = (right as NSString).length
    if selected.location >= leftCount, NSMaxRange(selected) + rightCount <= source.length {
      let whole = NSRange(location: selected.location - leftCount, length: leftCount + selected.length + rightCount)
      if source.substring(with: whole) == left + inner + right {
        text = source.replacingCharacters(in: whole, with: inner)
        selection = NSRange(location: whole.location, length: selected.length)
        return
      }
    }
    text = source.replacingCharacters(in: selected, with: left + inner + right)
    selection = NSRange(location: selected.location + leftCount, length: selected.length)
  }
  private func prefixLines(_ prefix: String) {
    let source = text as NSString
    let linesRange = source.lineRange(for: range)
    let lines = source.substring(with: linesRange).components(separatedBy: "\n")
    let remove = lines.filter { !$0.isEmpty }.allSatisfy { $0.hasPrefix(prefix) } && lines.contains { !$0.isEmpty }
    let updated = lines.enumerated().map { index, line in
      if lines.count > 1 && index == lines.count - 1 && line.isEmpty { return line }
      return remove && line.hasPrefix(prefix) ? String(line.dropFirst(prefix.count)) : prefix + line
    }.joined(separator: "\n")
    text = source.replacingCharacters(in: linesRange, with: updated)
    selection = NSRange(location: linesRange.location + (updated as NSString).length, length: 0)
  }
}

private struct MailSelectionEditor: UIViewRepresentable {
  @Binding var text: String
  @Binding var selection: NSRange
  final class Coordinator: NSObject, UITextViewDelegate {
    var editor: MailSelectionEditor
    var syncing = false
    init(_ editor: MailSelectionEditor) { self.editor = editor }
    func textViewDidChange(_ view: UITextView) {
      guard !syncing else { return }
      editor.text = view.text
      editor.selection = view.selectedRange
    }
    func textViewDidChangeSelection(_ view: UITextView) {
      if !syncing { editor.selection = view.selectedRange }
    }
  }
  func makeCoordinator() -> Coordinator { Coordinator(self) }
  func makeUIView(context: Context) -> UITextView {
    let view = UITextView()
    view.font = .preferredFont(forTextStyle: .body)
    view.adjustsFontForContentSizeCategory = true
    view.delegate = context.coordinator
    view.backgroundColor = .clear
    view.textContainer.lineFragmentPadding = 0
    view.accessibilityLabel = mailText("compose.message")
    return view
  }
  func updateUIView(_ view: UITextView, context: Context) {
    let coordinator = context.coordinator
    coordinator.editor = self
    coordinator.syncing = true
    defer { coordinator.syncing = false }
    if view.text != text { view.text = text }
    if view.markedTextRange == nil, view.selectedRange != selection, NSMaxRange(selection) <= (text as NSString).length {
      view.selectedRange = selection
    }
  }
}

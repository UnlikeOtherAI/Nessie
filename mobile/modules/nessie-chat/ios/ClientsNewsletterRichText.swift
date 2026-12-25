import SwiftUI
import UIKit

/// The native text view edits a formatted paragraph. Only the
/// email contract's markup crosses back into the document; clipboard HTML,
/// styles, embedded objects and event handlers never enter the canvas.
struct NewsletterRichText: View {
  @Binding var html: String
  @State private var command = NewsletterFormatCommand()
  @State private var address = ""
  @State private var addingLink = false
  private let tools = [
    ("bold","bold","bold"), ("italic","italic","italic"), ("underline","underline","underline"),
    ("strike","strikeThrough","strikethrough"), ("quote","formatBlock","text.quote"),
    ("bulletList","insertUnorderedList","list.bullet"), ("numberedList","insertOrderedList","list.number"),
    ("alignLeft","justifyLeft","text.alignleft"), ("alignCenter","justifyCenter","text.aligncenter"),
    ("alignRight","justifyRight","text.alignright"),
  ]
  var body: some View {
    VStack(alignment: .leading) {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack {
          ForEach(tools, id: \.0) { label, cmd, icon in
            Button { command = NewsletterFormatCommand(name: cmd, argument: cmd == "formatBlock" ? "blockquote" : "") } label: {
              Image(systemName: icon).frame(width: 36, height: 44)
            }.accessibilityLabel(newsletterText("builder.richText." + label))
          }
          Button { addingLink = true } label: { Image(systemName:"link").frame(width:36,height:44) }
            .accessibilityLabel(newsletterText("builder.richText.link"))
          Button { command = NewsletterFormatCommand(name:"unlink") } label: { Image(systemName:"link.badge.minus").frame(width:36,height:44) }
            .accessibilityLabel(newsletterText("builder.richText.linkRemove"))
        }.buttonStyle(.borderless)
      }
      NewsletterEditableParagraph(html: $html, command: command).frame(minHeight: 136)
    }
    .alert(newsletterText("builder.richText.linkAddress"), isPresented: $addingLink) {
      TextField(newsletterText("builder.richText.linkPlaceholder"), text: $address).textInputAutocapitalization(.never)
      Button(newsletterText("actions.cancel"), role:.cancel) {}
      Button(newsletterText("builder.richText.linkApply")) {
        command = NewsletterFormatCommand(name:"createLink", argument:newsletterLinkAddress(address) ?? "")
        address = ""
      }.disabled(newsletterLinkAddress(address) == nil)
    }
  }
}

/// What a person types is rarely the whole address: "acme.com" is a web address they did not finish
/// and "hello@acme.com" a mail one. Any other scheme is refused, not completed. The web's rule.
func newsletterLinkAddress(_ typed: String) -> String? {
  let value = typed.trimmingCharacters(in: .whitespacesAndNewlines)
  func matches(_ pattern: String) -> Bool {
    value.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
  }
  guard !value.isEmpty, !matches(#"\s"#) else { return nil }
  if matches(#"^(https?://|mailto:|tel:)\S+$"#) { return value }
  if matches("^[a-z][a-z0-9+.-]*:") { return nil }
  if matches(#"^[^@/]+@[^@/]+\.[^@/]+$"#) { return "mailto:" + value }
  return matches(#"^[^/]+\.[^/]+"#) ? "https://" + value : nil
}

private struct NewsletterFormatCommand {
  var id = UUID()
  var name = ""
  var argument = ""
}

private struct NewsletterEditableParagraph: UIViewRepresentable {
  @Binding var html: String
  let command: NewsletterFormatCommand

  final class PlainPasteTextView: UITextView {
    override func paste(_ sender: Any?) {
      if let text = UIPasteboard.general.string { insertText(text) }
    }
  }

  final class Coordinator: NSObject, UITextViewDelegate {
    var parent: NewsletterEditableParagraph
    var value: String?
    var last: UUID?
    var size = DynamicTypeSize.large
    private var plain: ClientsNativeHTML.Attributes { ClientsNativeHTML.bodyAttributes(size) }

    init(_ parent: NewsletterEditableParagraph) { self.parent = parent }

    func textViewDidChange(_ view: UITextView) {
      guard view.markedTextRange == nil else { return }
      let html = ClientsNativeHTML.export(view.attributedText)
      value = html
      parent.html = html
    }

    func apply(_ command: NewsletterFormatCommand, to view: UITextView) {
      let selection = view.selectedRange
      let storage = view.textStorage
      guard NSMaxRange(selection) <= storage.length else { return }
      var resultingSelection = selection
      switch command.name {
      case "justifyLeft", "justifyCenter", "justifyRight":
        let alignment: NSTextAlignment = command.name == "justifyCenter" ? .center :
          command.name == "justifyRight" ? .right : .left
        let range = (storage.string as NSString).paragraphRange(for: selection)
        let selected = storage.attributedSubstring(from: range)
        selected.enumerateAttribute(.paragraphStyle, in: NSRange(location: 0, length: selected.length)) { value, span, _ in
          let style = (value as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle ?? NSMutableParagraphStyle()
          style.alignment = alignment
          storage.addAttribute(.paragraphStyle, value: style,
            range: NSRange(location: range.location + span.location, length: span.length))
        }
        let style = NSMutableParagraphStyle()
        style.alignment = alignment
        view.typingAttributes[.paragraphStyle] = style
      case "formatBlock", "insertUnorderedList", "insertOrderedList":
        let range = (storage.string as NSString).paragraphRange(for: selection)
        let original = storage.attributedSubstring(from: range)
        let replacement = NSMutableAttributedString(string: "")
        let raw = original.string as NSString
        var offset = 0
        var index = 0
        repeat {
          let line = raw.lineRange(for: NSRange(location: offset, length: 0))
          let existing = ClientsNativeHTML.blockPrefix(in: raw.substring(with: line))
          let prefix = command.name == "formatBlock" ? "❯ " :
            command.name == "insertUnorderedList" ? "• " : "\(index + 1). "
          if existing != prefix {
            replacement.append(NSAttributedString(string: prefix, attributes: plain))
          }
          let start = line.location + existing.utf16.count
          replacement.append(original.attributedSubstring(from: NSRange(location: start, length: NSMaxRange(line) - start)))
          offset = NSMaxRange(line)
          index += 1
        } while offset < raw.length
        storage.replaceCharacters(in: range, with: replacement)
        resultingSelection = NSRange(location: range.location + replacement.length, length: 0)
        if resultingSelection.location > range.location, replacement.string.hasSuffix("\n") {
          resultingSelection.location -= 1
        }
      case "createLink", "unlink":
        if command.name == "createLink", let url = ClientsNativeHTML.link(command.argument) {
          if selection.length == 0 {
            var attributes = plain
            attributes[.link] = url
            let text = NSAttributedString(string: command.argument, attributes: attributes)
            storage.insert(text, at: selection.location)
            resultingSelection = NSRange(location: selection.location + text.length, length: 0)
          } else { storage.addAttribute(.link, value: url, range: selection) }
        } else if command.name == "unlink" {
          if selection.length > 0 { storage.removeAttribute(.link, range: selection) }
          else if selection.location > 0 {
            var range = NSRange()
            if storage.attribute(.link, at: selection.location - 1, effectiveRange: &range) != nil {
              storage.removeAttribute(.link, range: range)
            }
          }
          view.typingAttributes.removeValue(forKey: .link)
        }
      default:
        if selection.length == 0 {
          view.typingAttributes = formatted(view.typingAttributes, command: command.name)
        } else {
          let selected = storage.attributedSubstring(from: selection)
          selected.enumerateAttributes(in: NSRange(location: 0, length: selected.length)) { attributes, range, _ in
            storage.setAttributes(formatted(attributes, command: command.name),
              range: NSRange(location: selection.location + range.location, length: range.length))
          }
        }
      }
      let typing = view.typingAttributes
      view.selectedRange = resultingSelection
      view.typingAttributes = typing
      view.becomeFirstResponder()
      textViewDidChange(view)
    }

    private func formatted(_ attributes: [NSAttributedString.Key: Any], command: String) -> [NSAttributedString.Key: Any] {
      var result = attributes
      if command == "bold" || command == "italic" {
        let font = attributes[.font] as? UIFont ?? .preferredFont(forTextStyle: .body)
        let trait: UIFontDescriptor.SymbolicTraits = command == "bold" ? .traitBold : .traitItalic
        let traits = font.fontDescriptor.symbolicTraits.symmetricDifference(trait)
        if let descriptor = font.fontDescriptor.withSymbolicTraits(traits) {
          result[.font] = UIFont(descriptor: descriptor, size: font.pointSize)
        }
      } else {
        let key: NSAttributedString.Key = command == "underline" ? .underlineStyle : .strikethroughStyle
        result[key] = (attributes[key] as? Int ?? 0) == 0 ? NSUnderlineStyle.single.rawValue : 0
      }
      return result
    }
  }

  func makeCoordinator() -> Coordinator { Coordinator(self) }

  func makeUIView(context: Context) -> UITextView {
    let view = PlainPasteTextView()
    view.backgroundColor = .clear
    view.adjustsFontForContentSizeCategory = true
    view.typingAttributes = ClientsNativeHTML.bodyAttributes(context.environment.dynamicTypeSize)
    view.delegate = context.coordinator
    view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return view
  }

  func updateUIView(_ view: UITextView, context: Context) {
    let coordinator = context.coordinator
    coordinator.parent = self
    let size = context.environment.dynamicTypeSize
    view.followTextSize(size)
    if coordinator.value != html || coordinator.size != size, view.markedTextRange == nil {
      coordinator.value = html
      coordinator.size = size
      view.attributedText = ClientsNativeHTML.render(html, size: size, editing: true).text
      if view.textStorage.length == 0 { view.typingAttributes = ClientsNativeHTML.bodyAttributes(size) }
    }
    if coordinator.last != command.id, !command.name.isEmpty {
      coordinator.last = command.id
      // Binding updates belong outside SwiftUI's representable update pass.
      DispatchQueue.main.async { [weak view] in
        guard let view, view.markedTextRange == nil, coordinator.last == command.id else { return }
        coordinator.apply(command, to: view)
      }
    }
  }
}

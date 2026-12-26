import JavaScriptCore
import SwiftUI
import UIKit

struct ClientsRenderedForm {
  let preview: String
  let embedCode: String
  let assistantBrief: String
  let pageURL: String
}

@MainActor
enum ClientsOfflineRenderer {
  private static var cachedContext: JSContext?
  private static var idleReleaseTask: Task<Void, Never>?
  private static let memoryObserver: [NSObjectProtocol] = [
    NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
    ) { _ in Task { @MainActor in releaseContext() } },
    NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
    ) { _ in Task { @MainActor in releaseContext() } },
  ]

  static func releaseContext() {
    idleReleaseTask?.cancel()
    idleReleaseTask = nil
    cachedContext = nil
  }

  private static func scheduleRelease() {
    idleReleaseTask?.cancel()
    idleReleaseTask = Task {
      try? await Task.sleep(nanoseconds: 60_000_000_000)
      guard !Task.isCancelled else { return }
      releaseContext()
    }
  }

  private static func acquireContext() -> JSContext? {
    _ = memoryObserver
    if let cachedContext { return cachedContext }
    guard let context = JSContext(),
          let url = nativeStrings.url(forResource: "ClientsRenderer.generated", withExtension: "js"),
          let source = try? String(contentsOf: url, encoding: .utf8) else { return nil }
    let uuid: @convention(block) () -> String = { UUID().uuidString.lowercased() }
    let crypto = JSValue(newObjectIn: context)
    crypto?.setObject(uuid, forKeyedSubscript: "randomUUID" as NSString)
    context.setObject(crypto, forKeyedSubscript: "crypto" as NSString)
    // The contracts clone their JSON dictionaries of translated words. Bare
    // JavaScriptCore has no browser structuredClone global.
    context.evaluateScript("globalThis.structuredClone ??= value => JSON.parse(JSON.stringify(value))")
    context.evaluateScript(source, withSourceURL: url)
    guard context.exception == nil else { return nil }
    cachedContext = context
    return context
  }

  static func call(_ name: String, _ args: [Any]) throws -> JSValue {
    guard let context = acquireContext() else { throw ChatFailure(message: newsletterText("errors.notSaved")) }
    defer { scheduleRelease() }
    context.exception = nil
    let result = context.objectForKeyedSubscript("ClientsRenderer")?.invokeMethod(name, withArguments: args)
    guard context.exception == nil, let result, !result.isUndefined else {
      throw ChatFailure(message: newsletterText("errors.notSaved"))
    }
    return result
  }
  static func value(_ name: String, _ args: [Any] = []) throws -> ChatValue {
    guard let result = try call(name, args).toObject() else { throw ChatFailure(message: newsletterText("errors.notSaved")) }
    return try JSONDecoder().decode(ChatValue.self, from: JSONSerialization.data(withJSONObject: result))
  }

  static func form(_ name: String, _ form: ChatValue, _ api: URL, _ admin: URL) throws -> ClientsRenderedForm {
    func origin(_ url: URL) throws -> String {
      guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
            ["https","http"].contains(parts.scheme ?? ""), parts.host != nil, parts.user == nil, parts.password == nil else {
        throw ChatFailure(message: newsletterText("forms.loadFailedOne"))
      }
      parts.path = ""
      parts.query = nil
      parts.fragment = nil
      guard let origin = parts.string else { throw ChatFailure(message: newsletterText("forms.loadFailedOne")) }
      return origin
    }
    let origins = ["api":try origin(api), "admin":try origin(admin)]
    let result = try value(name, [form.json, origins])
    return ClientsRenderedForm(preview: result["preview"].text, embedCode: result["embedCode"].text,
      assistantBrief: result["assistantBrief"].text, pageURL: result["pageURL"].text)
  }
}

@MainActor
func clientsRenderContactForm(_ form: ChatValue, apiOrigin: URL, adminOrigin: URL) throws -> ClientsRenderedForm {
  try ClientsOfflineRenderer.form("contact", form, apiOrigin, adminOrigin)
}

struct ClientsOfflinePreview: View {
  let html: String

  var body: some View {
    ScrollView {
      ClientsNativeHTMLView(html: html, preview: true)
        .padding()
    }
  }
}

struct ClientsNativeHTMLView: View {
  let html: String
  var remoteImages = false
  var preview = false
  var onMailto: ((URL) -> Void)?
  @Environment(\.dynamicTypeSize) private var textSize
  @State private var loaded: [URL: UIImage] = [:]
  @State private var rendered = NSAttributedString()
  @State private var width: CGFloat = 320

  private var renderKey: String {
    "\(html.hashValue)|\(remoteImages)|\(preview)|\(Int(width.rounded()))|\(textSize)"
  }

  var body: some View {
    GeometryReader { geometry in
      Color.clear.preference(key: ClientsHTMLWidth.self, value: geometry.size.width)
    }
    .frame(height: 0)
    .onPreferenceChange(ClientsHTMLWidth.self) { next in
      if abs(next - width) >= 1 { width = next }
    }
    ClientsAttributedBody(text: rendered, activateLinks: !preview, onMailto: onMailto)
      .task(id: renderKey) {
        let initial = ClientsNativeHTML.render(
          html, size: textSize, images: remoteImages ? loaded : [:], width: width, preview: preview
        )
        rendered = initial.text
        guard remoteImages, !initial.images.isEmpty else { return }
        let missing = initial.images.prefix(20).filter { loaded[$0] == nil }
        guard !missing.isEmpty else { return }
        let session = NewsletterPictures.session()
        defer { session.invalidateAndCancel() }
        var fetched = loaded
        var changed = false
        for url in missing {
          guard !Task.isCancelled else { return }
          guard let (file, response) = try? await session.download(from: url) else { continue }
          defer { try? FileManager.default.removeItem(at: file) }
          guard (response as? HTTPURLResponse)?.statusCode == 200,
                response.mimeType?.hasPrefix("image/") == true,
                let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize,
                (1...5_000_000).contains(size),
                let image = ChatAvatarImages.downsample(url: file, maxPixelSize: 800),
                !Task.isCancelled else { continue }
          fetched[url] = image
          changed = true
        }
        guard changed, !Task.isCancelled else { return }
        loaded = fetched
        rendered = ClientsNativeHTML.render(
          html, size: textSize, images: fetched, width: width, preview: preview
        ).text
      }
      .onDisappear { loaded.removeAll(keepingCapacity: false) }
      .onReceive(NotificationCenter.default.publisher(for: UIApplication.didReceiveMemoryWarningNotification)) { _ in
        loaded.removeAll(keepingCapacity: false)
      }
      .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in
        loaded.removeAll(keepingCapacity: false)
      }
  }
}

private struct ClientsHTMLWidth: PreferenceKey {
  static let defaultValue: CGFloat = 320
  static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

private struct ClientsAttributedBody: UIViewRepresentable {
  let text: NSAttributedString
  let activateLinks: Bool
  let onMailto: ((URL) -> Void)?

  final class Coordinator: NSObject, UITextViewDelegate {
    var onMailto: ((URL) -> Void)?

    func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
      guard case .link(let url) = textItem.content, url.scheme?.lowercased() == "mailto",
            let onMailto else { return defaultAction }
      return UIAction { _ in onMailto(url) }
    }
  }

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeUIView(context: Context) -> UITextView {
    let view = UITextView()
    view.delegate = context.coordinator
    view.backgroundColor = .clear
    view.isEditable = false
    view.isSelectable = true
    view.isScrollEnabled = false
    view.textContainerInset = .zero
    view.textContainer.lineFragmentPadding = 0
    return view
  }

  func updateUIView(_ view: UITextView, context: Context) {
    context.coordinator.onMailto = onMailto
    view.overrideUserInterfaceStyle = context.environment.colorScheme == .dark ? .dark : .light
    let visible = NSMutableAttributedString(attributedString: text)
    if !activateLinks { visible.removeAttribute(.link, range: NSRange(location: 0, length: visible.length)) }
    if view.attributedText != visible { view.attributedText = visible }
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
    guard let width = proposal.width, width > 0 else { return nil }
    return uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
  }
}

@MainActor
enum ClientsNativeHTML {
  typealias Attributes = [NSAttributedString.Key: Any]

  static func bodyAttributes(_ size: DynamicTypeSize) -> Attributes {
    [.font: UIFont.preferredFont(forTextStyle: .body, compatibleWith: size.traits), .foregroundColor: UIColor.label]
  }

  private static let tokens = #/<!--[\s\S]*?-->|</?[a-zA-Z][\w:-]*(?:"[^"]*"|'[^']*'|[^'"<>])*>|<![^>]*>|[^<]+|</#
  private static let name = #/^</?([a-zA-Z][\w:-]*)/#
  private static let attribute = #/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/#
  private static let entities = #/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/#
  private static let prefixes = #/^(?:❯ |• |[0-9]+\. )/#
  private static let blocks: Set<String> = ["p", "div", "section", "article", "header", "footer",
    "main", "form", "fieldset", "legend", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "li", "tr", "pre"]
  private static let hidden: Set<String> = ["head", "title", "style", "script", "iframe", "object", "svg", "template",
    "noscript", "video", "audio"]
  private static let void: Set<String> = ["br", "hr", "img", "input", "meta", "link", "source", "area", "wbr", "base", "col"]

  private struct Frame {
    let tag: String
    let attributes: Attributes
    let hidden: Bool
    var count = 0
  }

  static func link(_ string: String) -> URL? {
    guard let url = URL(string: string), let scheme = url.scheme?.lowercased() else { return nil }
    switch scheme {
    case "http", "https":
      return url.host != nil && url.user == nil && url.password == nil ? url : nil
    case "mailto", "tel": return url
    default: return nil
    }
  }

  static func blockPrefix(in line: String) -> String {
    line.firstMatch(of: prefixes).map { String($0.0) } ?? ""
  }

  static func render(_ html: String, size: DynamicTypeSize, editing: Bool = false, images: [URL: UIImage] = [:],
                     width: CGFloat = 320, preview: Bool = false) -> (text: NSAttributedString, images: [URL]) {
    let output = NSMutableAttributedString(string: "")
    var stack = [Frame(tag: "", attributes: bodyAttributes(size), hidden: false)]
    var urls: [URL] = []
    var needsBreak = false
    var pendingSpace = false

    func append(_ string: String, attributes: Attributes) {
      if needsBreak, output.length > 0, !output.string.hasSuffix("\n") {
        output.append(NSAttributedString(string: "\n", attributes: attributes))
      }
      needsBreak = false
      output.append(NSAttributedString(string: string, attributes: attributes))
    }

    for match in html.matches(of: tokens) {
      let token = match.0
      let current = stack[stack.count - 1]
      guard let tagMatch = token.firstMatch(of: name) else {
        guard !token.hasPrefix("<!") && !current.hidden else { continue }
        let decoded = decode(String(token))
        if stack.contains(where: { $0.tag == "pre" }) {
          append(decoded, attributes: current.attributes)
          continue
        }
        let words = decoded.split(whereSeparator: { $0.isWhitespace && $0 != "\u{00a0}" })
        if !words.isEmpty {
          let separates = pendingSpace || decoded.first?.isWhitespace == true
          let space = separates && !needsBreak && output.length > 0 && !output.string.hasSuffix("\n") ? " " : ""
          append(space + words.joined(separator: " "), attributes: current.attributes)
        }
        pendingSpace = decoded.last?.isWhitespace ?? pendingSpace
        continue
      }
      let tag = tagMatch.1.lowercased()
      if token.hasPrefix("</") {
        if let index = stack.lastIndex(where: { $0.tag == tag }), index > 0 {
          let wasHidden = stack[index].hidden
          stack.removeSubrange(index...)
          if !wasHidden, blocks.contains(tag) || tag == "option" { needsBreak = true; pendingSpace = false }
        }
        continue
      }
      var values: [String: String] = [:]
      for item in token[tagMatch.0.endIndex...].matches(of: attribute) {
        if let value = item.2 ?? item.3 ?? item.4 { values[item.1.lowercased()] = String(value) }
      }
      let style = values["style"] ?? ""
      let declarations = style.split(separator: ";").map { $0.split(separator: ":", maxSplits: 1) }
      func property(_ key: String) -> String? {
        declarations.last { parts in
          parts.count == 2 && parts[0].trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == key
        }?[1].trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      }
      let concealed = current.hidden || hidden.contains(tag) || values["aria-hidden"] == "true" ||
        property("display") == "none" || property("visibility") == "hidden"
      var attributes = current.attributes
      if !concealed {
        attributes = styled(tag, href: values["href"], alignment: property("text-align"), inherited: attributes)
        if blocks.contains(tag) || tag == "option" { needsBreak = true; pendingSpace = false }
        if tag == "br" || tag == "hr" {
          let alreadyBreaking = needsBreak
          needsBreak = false
          append(alreadyBreaking && !output.string.hasSuffix("\n") ? "\n\n" : "\n", attributes: attributes)
          pendingSpace = false
        } else if tag == "li" {
          if let index = stack.lastIndex(where: { $0.tag == "ol" || $0.tag == "ul" }), stack[index].tag == "ol" {
            stack[index].count += 1
            append("\(stack[index].count). ", attributes: attributes)
          } else { append("• ", attributes: attributes) }
        } else if tag == "blockquote", editing {
          append("❯ ", attributes: attributes)
        } else if tag == "td", output.length > 0, !needsBreak {
          pendingSpace = true
        } else if tag == "img", !editing {
          let source = decode(values["data-blocked-src"] ?? values["src"] ?? "")
          let remote = link(source).flatMap { url in ["http", "https"].contains(url.scheme?.lowercased() ?? "") ? url : nil }
          if let remote, !urls.contains(remote) { urls.append(remote) }
          if let image = remote.flatMap({ images[$0] }) ?? embeddedImage(source) {
            let attachment = NSTextAttachment()
            attachment.image = image
            let requested = CGFloat(Double(values["width"] ?? "") ?? Double(image.size.width))
            let scaled = min(max(1, width), image.size.width, requested > 0 ? requested : image.size.width)
            attachment.bounds = CGRect(x: 0, y: 0, width: scaled, height: scaled * image.size.height / max(1, image.size.width))
            let marker = NSAttributedString(attachment: attachment)
            append(marker.string, attributes: attributes.merging([.attachment: attachment]) { _, new in new })
          } else if let alt = values["alt"], !alt.isEmpty { append(decode(alt), attributes: attributes) }
        } else if preview, ["input", "textarea", "select", "button"].contains(tag) {
          let type = values["type"]?.lowercased()
          switch type {
          case "hidden": break
          case "radio": append("◯ ", attributes: attributes)
          case "checkbox": append("☐ ", attributes: attributes)
          case "submit": append(decode(values["value"] ?? ""), attributes: styled("strong", inherited: attributes))
          default:
            needsBreak = true
            append("  " + decode(values["placeholder"] ?? "") + (tag == "textarea" ? "\n____________________" : " ____________________"),
              attributes: attributes)
            needsBreak = true
          }
        }
      }
      if !void.contains(tag) && !token.hasSuffix("/>") {
        stack.append(Frame(tag: tag, attributes: attributes, hidden: concealed))
      }
    }
    return (output, urls)
  }

  private static func embeddedImage(_ source: String) -> UIImage? {
    guard source.utf8.count < 12_000_000, let comma = source.firstIndex(of: ","),
          ["data:image/png;base64", "data:image/jpeg;base64", "data:image/gif;base64", "data:image/webp;base64"]
            .contains(source[..<comma].lowercased()),
          let data = Data(base64Encoded: String(source[source.index(after: comma)...])) else { return nil }
    return ChatAvatarImages.downsample(data, maxPixelSize: 800)
  }

  private static func styled(_ tag: String, href: String? = nil, alignment: String? = nil,
                             inherited: Attributes) -> Attributes {
    var attributes = inherited
    let font = inherited[.font] as? UIFont ?? .preferredFont(forTextStyle: .body)
    var traits = font.fontDescriptor.symbolicTraits
    let heading = ["h1", "h2", "h3", "h4", "h5", "h6"].contains(tag)
    if heading || ["b", "strong", "th"].contains(tag) { traits.insert(.traitBold) }
    if ["i", "em"].contains(tag) { traits.insert(.traitItalic) }
    if let descriptor = font.fontDescriptor.withSymbolicTraits(traits) {
      attributes[.font] = UIFont(descriptor: descriptor, size: heading ? font.pointSize + (tag == "h1" ? 9 : 4) : font.pointSize)
    }
    if tag == "u" { attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue }
    if ["s", "strike", "del"].contains(tag) { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
    if tag == "a", let href, let url = link(decode(href)) { attributes[.link] = url }
    if alignment != nil || tag == "blockquote" || heading {
      let paragraph = (attributes[.paragraphStyle] as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle
        ?? NSMutableParagraphStyle()
      switch alignment {
      case "left": paragraph.alignment = .left
      case "center": paragraph.alignment = .center
      case "right": paragraph.alignment = .right
      default: break
      }
      if tag == "blockquote" { paragraph.headIndent += 16; paragraph.firstLineHeadIndent += 16 }
      if heading { paragraph.paragraphSpacingBefore = 8; paragraph.paragraphSpacing = 4 }
      attributes[.paragraphStyle] = paragraph
    }
    return attributes
  }

  private static func decode(_ value: String) -> String {
    let symbols = ["amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "nbsp": "\u{00a0}",
      "ndash": "–", "mdash": "—", "rsquo": "’", "lsquo": "‘", "rdquo": "”", "ldquo": "“", "hellip": "…", "copy": "©"]
    var result = value
    for match in value.matches(of: entities).reversed() {
      let entity = match.1
      let number = entity.hasPrefix("#x") ? UInt32(entity.dropFirst(2), radix: 16) :
        entity.hasPrefix("#") ? UInt32(entity.dropFirst()) : nil
      if let replacement = number.flatMap(UnicodeScalar.init).map(String.init) ?? symbols[String(entity)] {
        // Replace by UTF-16 offset since editing a String can invalidate its indices.
        let range = NSRange(match.range, in: value)
        result = (result as NSString).replacingCharacters(in: range, with: replacement)
      }
    }
    return result
  }

  private static func escape(_ text: String) -> String {
    text.replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
      .replacingOccurrences(of: "\"", with: "&quot;")
  }

  static func export(_ text: NSAttributedString) -> String {
    let source = text.string as NSString
    var html = ""
    var list: String?
    var offset = 0
    while offset < source.length {
      let line = source.lineRange(for: NSRange(location: offset, length: 0))
      offset = NSMaxRange(line)
      let raw = source.substring(with: line)
      let prefix = blockPrefix(in: raw)
      let kind: String? = prefix == "• " ? "ul" : prefix == "❯ " || prefix.isEmpty ? nil : "ol"
      if kind != list {
        if let list { html += "</\(list)>" }
        if let kind { html += "<\(kind)>" }
        list = kind
      }
      let count = raw.trimmingCharacters(in: .newlines).utf16.count - prefix.utf16.count
      let range = NSRange(location: line.location + prefix.utf16.count, length: max(0, count))
      var body = ""
      text.enumerateAttributes(in: range) { attributes, span, _ in
        var part = escape(source.substring(with: span))
        if let traits = (attributes[.font] as? UIFont)?.fontDescriptor.symbolicTraits {
          if traits.contains(.traitBold) { part = "<strong>\(part)</strong>" }
          if traits.contains(.traitItalic) { part = "<em>\(part)</em>" }
        }
        if (attributes[.underlineStyle] as? Int ?? 0) != 0 { part = "<u>\(part)</u>" }
        if (attributes[.strikethroughStyle] as? Int ?? 0) != 0 { part = "<s>\(part)</s>" }
        if let url = attributes[.link] as? URL, link(url.absoluteString) != nil {
          part = "<a href=\"\(escape(url.absoluteString))\">\(part)</a>"
        }
        body += part
      }
      let tag = kind != nil ? "li" : prefix == "❯ " ? "blockquote" : "p"
      let alignment = (text.attribute(.paragraphStyle, at: line.location, effectiveRange: nil) as? NSParagraphStyle)?.alignment
      var style = ""
      if tag == "p", let alignment {
        switch alignment {
        case .center: style = " style=\"text-align:center\""
        case .right: style = " style=\"text-align:right\""
        case .left: style = " style=\"text-align:left\""
        default: break
        }
      }
      html += "<\(tag)\(style)>\(body.isEmpty ? "<br>" : body)</\(tag)>"
    }
    if let list { html += "</\(list)>" }
    return html
  }
}

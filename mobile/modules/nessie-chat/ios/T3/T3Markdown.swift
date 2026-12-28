import NessieUI
import SwiftUI

/// An agent's words as T3 sets them: 16-point text, code without a tile, files as chips with their own icon.
struct T3Markdown: View {
  let text: String
  var ink: T3Look.Ink = .foreground

  var body: some View {
    T3MarkdownBlocks(blocks: ChatMarkdownParser.blocks(text), ink: ink)
      .frame(maxWidth: .infinity, alignment: .leading)
      .environment(\.openURL, OpenURLAction { url in
        guard T3Link(url) != .file else { return .handled }
        ChatMessageLinks.take(url)
        return .handled
      })
  }
}

/// What a link in a session leads to. A path on the computer is a file; the phone shows its name.
enum T3Link: Equatable {
  case web(host: String), file, app

  init(_ url: URL) {
    let scheme = url.scheme?.lowercased() ?? ""
    if ["http", "https"].contains(scheme) {
      self = .web(host: url.host?.lowercased() ?? "")
    } else if scheme.isEmpty, let path = ChatMessageLinks.appPath(url), !Self.isFile(path) {
      self = .app
    } else {
      self = scheme.isEmpty || scheme == "file" ? .file : .app
    }
  }

  private static func isFile(_ path: String) -> Bool {
    let known = ["/Users/", "/home/", "/private/", "/tmp/", "/var/", "/Volumes/", "/opt/", "/etc/"]
    return known.contains(where: path.hasPrefix) || !(path as NSString).pathExtension.isEmpty
  }

  static func symbol(_ name: String) -> String {
    switch (name.lowercased() as NSString).pathExtension.prefix(while: { $0.isLetter || $0.isNumber }) {
    case "png", "jpg", "jpeg", "gif", "webp", "svg", "heic", "ico": "photo"
    case "mp4", "mov", "webm": "film"
    case "mp3", "wav", "m4a": "waveform"
    case "md", "txt", "pdf", "doc", "docx", "rtf": "doc.text"
    case "json", "yml", "yaml", "toml", "xml", "plist": "curlybraces"
    case "zip", "gz", "tar", "ipa", "apk": "doc.zipper"
    case "": "folder"
    default: "chevron.left.forwardslash.chevron.right"
    }
  }
}

private struct T3MarkdownBlocks: View {
  @Environment(\.t3Look) private var look
  let blocks: [ChatMarkdownBlock]
  let ink: T3Look.Ink

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ForEach(Array(blocks.enumerated()), id: \.offset) { index, block in view(block, first: index == 0) }
    }
  }

  private func words(_ text: String, _ size: CGFloat = 16, _ weight: Font.Weight = .regular) -> some View {
    let height = size == 16 ? 23 : size * 1.35
    let leading = max(0, (height - size * 1.193) * look.scale)
    return T3Inline(look: look, size: size, weight: weight, ink: ink).text(text)
      .lineSpacing(leading).padding(.vertical, leading / 2)
      .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func view(_ block: ChatMarkdownBlock, first: Bool) -> AnyView {
    switch block {
    case .heading(let level, let text):
      return AnyView(
        words(text, 16 * (1.6 - CGFloat(min(6, level)) * 0.1), .bold).padding(.top, first ? 0 : 8)
          .accessibilityAddTraits(.isHeader))
    case .paragraph(let text): return AnyView(words(text))
    case .code(let language, let text): return AnyView(T3Code(language: language, text: text))
    case .quote(let inner):
      return AnyView(
        HStack(alignment: .top, spacing: 12) {
          Rectangle().fill(look[.border]).frame(width: 2)
          T3MarkdownBlocks(blocks: inner, ink: .muted)
        }.fixedSize(horizontal: false, vertical: true))
    case .list(let ordered, let start, let items): return AnyView(list(ordered, start, items))
    case .table(let header, let alignments, let rows): return AnyView(table(header, alignments, rows))
    case .rule:
      return AnyView(Rectangle().fill(look[.border]).frame(height: 1).padding(.vertical, 8))
    }
  }

  private func list(_ ordered: Bool, _ start: Int, _ items: [ChatMarkdownListItem]) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      ForEach(Array(items.enumerated()), id: \.offset) { index, item in
        HStack(alignment: .firstTextBaseline, spacing: 12 * look.scale) {
          if let checked = item.checked {
            Image(systemName: checked ? "checkmark.square.fill" : "square").font(look.symbol(14))
              .foregroundStyle(look[checked ? .link : .muted])
          } else {
            Text(ordered ? String(start + index) + "." : "•").font(look.font(.body)).monospacedDigit()
              .foregroundStyle(look[.muted]).frame(minWidth: ordered ? 18 * look.scale : 8, alignment: .trailing)
          }
          T3MarkdownBlocks(blocks: item.blocks, ink: ink)
        }
      }
    }
  }

  private func table(_ header: [String], _ alignments: [ChatMarkdownAlignment], _ rows: [[String]]) -> some View {
    func side(_ column: Int) -> Alignment {
      guard column < alignments.count else { return .leading }
      return alignments[column] == .center ? .center : alignments[column] == .trailing ? .trailing : .leading
    }
    func cell(_ text: String, _ column: Int, _ weight: Font.Weight) -> some View {
      T3Inline(look: look, size: 16, weight: weight, ink: ink).text(text).textSelection(.enabled)
        .frame(maxWidth: 260 * look.scale, alignment: side(column)).fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 10).padding(.vertical, 7)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: side(column))
        .overlay(alignment: .trailing) { Rectangle().fill(look[.border]).frame(width: 0.5) }
    }
    return ScrollView(.horizontal, showsIndicators: false) {
      Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
        GridRow {
          ForEach(Array(header.enumerated()), id: \.offset) { cell($0.element, $0.offset, .bold) }
        }.background(look[.code])
        ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
          GridRow {
            ForEach(Array(row.enumerated()), id: \.offset) { cell($0.element, $0.offset, .regular) }
          }.overlay(alignment: .top) { Rectangle().fill(look[.border]).frame(height: 0.5) }
        }
      }
      .clipShape(.rect(cornerRadius: 8))
      .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(look[.border], lineWidth: 0.5) }
    }
    .padding(.top, 4).padding(.bottom, 4)
  }
}

/// One paragraph's words, with the icons T3 sets before a file and before a site it knows.
struct T3Inline {
  let look: T3Look
  let size: CGFloat
  let weight: Font.Weight
  let ink: T3Look.Ink

  @MainActor private static var githubs: [CGFloat: Image] = [:]

  @MainActor func text(_ source: String) -> Text {
    let parsed = (try? AttributedString(
      markdown: source, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
      ?? AttributedString(source)
    var result = Text("")
    var last: URL?
    for run in parsed.runs {
      let intent = run.inlinePresentationIntent ?? []
      var piece = AttributedString(parsed[run.range])
      let code = intent.contains(.code)
      var font = Font.system(
        size: size * look.scale * (code ? 0.9 : 1), weight: intent.contains(.stronglyEmphasized) ? .bold : weight,
        design: code ? .monospaced : .default)
      if intent.contains(.emphasized) { font = font.italic() }
      piece.font = font
      piece.foregroundColor = look[ink]
      if intent.contains(.strikethrough) { piece.strikethroughStyle = .single }
      if let link = run.link { result = result + icon(for: link, before: last); mark(&piece, link) }
      last = run.link
      result = result + Text(piece)
    }
    return result
  }

  private func mark(_ piece: inout AttributedString, _ link: URL) {
    switch T3Link(link) {
    case .file:
      // A path says little on a phone; its last part is the file.
      let words = String(piece.characters)
      let name = (words as NSString).lastPathComponent
      piece = AttributedString(words.contains("/") && !name.isEmpty ? name : words)
      piece.font = .system(size: size * look.scale, weight: .medium)
      piece.foregroundColor = look[.file]
      piece.link = link
    case .web(let host):
      piece.foregroundColor = look[.link]
      piece.underlineStyle = Self.known(host) ? nil : .single
    case .app:
      if ChatMessageLinks.follows(link) { piece.foregroundColor = look[.link] } else { piece.link = nil }
    }
  }

  private static func known(_ host: String) -> Bool { host == "github.com" || host.hasSuffix(".github.com") }

  @MainActor private func icon(for link: URL, before last: URL?) -> Text {
    guard link != last else { return Text("") }
    switch T3Link(link) {
    case .file:
      let name = link.lastPathComponent
      return Text("\(Image(systemName: T3Link.symbol(name)))\u{2009}")
        .font(.system(size: size * look.scale * 0.85)).foregroundStyle(look[.file])
    case .web(let host) where Self.known(host):
      guard let image = github() else { return Text("") }
      return Text("\(image)\u{2009}").font(.system(size: size * look.scale)).foregroundStyle(look[.link])
        .baselineOffset(-1.5 * look.scale)
    default: return Text("")
    }
  }

  /// The mark as a glyph in the line. It is drawn once for each text size.
  @MainActor private func github() -> Image? {
    let points = size * look.scale
    if let held = Self.githubs[points] { return held }
    let renderer = ImageRenderer(content: NessieBrandMark(.github, points: points, tint: .black))
    renderer.scale = 3
    let image = renderer.uiImage.map { Image(uiImage: $0.withRenderingMode(.alwaysTemplate)) }
    Self.githubs[points] = image
    return image
  }
}

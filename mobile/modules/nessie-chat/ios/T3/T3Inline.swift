import NessieUI
import SwiftUI
import UIKit

/// A file a message names, by T3's rules (`packages/t3-feed/src/paths.ts`): its icon and its short name.
struct T3FileChip: Decodable, Hashable, Sendable {
  let label, icon: String
  /// It stands in the text without a link or code around it.
  var bare: Bool?
  var thread: Bool?
}

/// A file uses a decoded path or its inline name. A thread keeps the original escaped address.
typealias T3FileChips = [String: T3FileChip]

/// What a link in a session leads to, unless it is a file.
enum T3Link: Equatable {
  case web(host: String), thread, app, none

  init(_ url: URL) {
    if url.absoluteString.hasPrefix("t3-thread://") || url.absoluteString.hasPrefix("https://app.t3.codes/threads/") {
      self = .thread
    } else if ChatMessageLinks.isWeb(url) {
      self = .web(host: url.host?.lowercased() ?? "")
    } else if let path = ChatMessageLinks.appPath(url), !Self.onDisk(path) {
      self = .app
    } else {
      self = .none
    }
  }

  private static func onDisk(_ path: String) -> Bool {
    let known = ["/Users/", "/home/", "/private/", "/tmp/", "/var/", "/Volumes/", "/opt/", "/etc/"]
    return known.contains(where: path.hasPrefix) || !(path as NSString).pathExtension.isEmpty
  }
}

/// One paragraph's words, with files as chips and T3's icon before a site it knows.
struct T3Inline {
  let look: T3Look
  let size: CGFloat
  let weight: Font.Weight
  let ink: T3Look.Ink
  let files: T3FileChips
  let threads: [String: T3LinkedThread]

  private var points: CGFloat { size * look.scale }

  @MainActor func text(_ source: String) -> Text {
    let parsed = (try? AttributedString(
      markdown: source, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
      ?? AttributedString(source)
    var result = Text("")
    var last: URL?
    for run in parsed.runs {
      let words = String(parsed[run.range].characters)
      let code = run.inlinePresentationIntent?.contains(.code) == true
      let address = run.link.map { $0.absoluteString.removingPercentEncoding ?? $0.absoluteString }
      if let file = files[address ?? (code ? words : "")], file.thread != true,
         !(run.link.map { T3Link($0) == .app } ?? false) {
        // A name written half in bold is two runs of one link, and still one file.
        if run.link == nil || run.link != last { result = result + chip(file) }
      } else if let link = run.link, T3Link(link) == .thread, let thread = threads[link.absoluteString] {
        if link != last { result = result + threadLink(link, thread.title) }
      } else if code || run.link != nil {
        if let link = run.link, link != last { result = result + icon(for: link) }
        result = result + Text(piece(parsed[run.range], run))
      } else {
        result = plain(parsed[run.range], run, words, after: result)
      }
      last = run.link
    }
    return result
  }

  /// Words that may name files by their whole path.
  @MainActor private func plain(
    _ part: AttributedSubstring, _ run: AttributedString.Runs.Run, _ words: String, after start: Text
  ) -> Text {
    let bare = words.contains("/") || words.contains("\\") ? files.filter { $0.value.bare == true } : [:]
    guard !bare.isEmpty else { return start + Text(piece(part, run)) }
    var result = start
    var rest = piece(part, run)
    let paths = bare.keys.sorted { $0.count > $1.count }
    while let next = paths.compactMap({ path in rest.range(of: path).map { (path, $0) } })
      .min(by: { $0.1.lowerBound < $1.1.lowerBound }) {
      result = result + Text(AttributedString(rest[..<next.1.lowerBound]))
      if let file = bare[next.0] {
        if file.thread == true, let link = URL(string: next.0) {
          result = result + threadLink(link, threads[next.0]?.title ?? next.0)
        } else {
          result = result + chip(file)
        }
      }
      rest = AttributedString(rest[next.1.upperBound...])
    }
    return result + Text(rest)
  }

  private func piece(_ part: AttributedSubstring, _ run: AttributedString.Runs.Run) -> AttributedString {
    let intent = run.inlinePresentationIntent ?? []
    let code = intent.contains(.code)
    var piece = AttributedString(part)
    var font = Font.system(
      size: points * (code ? 0.9 : 1), weight: intent.contains(.stronglyEmphasized) ? .bold : weight,
      design: code ? .monospaced : .default)
    if intent.contains(.emphasized) { font = font.italic() }
    piece.font = font
    piece.foregroundColor = look[code ? (ink == .bubbleInk ? .bubbleMuted : .muted) : ink]
    if intent.contains(.strikethrough) { piece.strikethroughStyle = .single }
    guard let link = run.link else { return piece }
    switch T3Link(link) {
    case .web(let host):
      piece.foregroundColor = look[.link]
      piece.underlineStyle = Self.known(host) ? nil : .single
    case .app: piece.foregroundColor = look[.link]
    case .thread:
      piece.foregroundColor = look[.threadLink]
      piece.font = .system(size: points, weight: .medium)
    case .none: piece.link = nil
    }
    return piece
  }

  /// T3 keeps a chip on one line and sets it off by a third of a letter on both sides.
  @MainActor private func chip(_ file: T3FileChip) -> Text {
    var name = AttributedString(file.label.replacingOccurrences(of: " ", with: "\u{00A0}"))
    name.font = .system(size: points, weight: .medium)
    name.foregroundColor = look[.file]
    if let last = name.characters.indices.last { name[last...].kern = 5 }
    guard let image = T3Glyphs.file(file.icon, points: points) else { return Text(name) }
    return Text(image).baselineOffset(-0.145 * points) + Text("\u{2060}") + Text(name)
  }

  private static func known(_ host: String) -> Bool { host == "github.com" || host.hasSuffix(".github.com") }

  @MainActor private func threadLink(_ link: URL, _ title: String) -> Text {
    var label = AttributedString(title)
    label.link = link
    label.font = .system(size: points, weight: .medium)
    label.foregroundColor = look[.threadLink]
    return icon(for: link) + Text(label)
  }

  @MainActor private func icon(for link: URL) -> Text {
    if T3Link(link) == .thread {
      // A narrow nonbreaking space keeps the mark with the first word, while the title itself can wrap.
      if let thread = threads[link.absoluteString], let glyph = thread.glyph, !glyph.isEmpty {
        let ink = thread.color.flatMap { devT3ProjectInk($0, project: thread.project, dark: look.dark) }
        if let image = T3Glyphs.project(glyph, ink: ink, points: points) {
          return Text(image).baselineOffset(-0.145 * points) + Text("\u{202f}")
        }
      }
      return Text(Image(systemName: "bubble.left.and.bubble.right"))
        .font(.system(size: points * 0.85, weight: .medium))
        .foregroundStyle(look[.threadLink]) + Text("\u{202f}")
    }
    guard case .web(let host) = T3Link(link), Self.known(host), let image = T3Glyphs.github(points: points)
    else { return Text("") }
    return Text("\(image)\u{2009}").font(.system(size: points)).foregroundStyle(look[.link])
      .baselineOffset(-1.5 * look.scale)
  }
}

/// The picture of a file's type, beside its name in a list.
struct T3FileIcon: View {
  let name: String
  let size: CGFloat
  var body: some View {
    Group { if let icon = T3Glyphs.plain(name) { icon.resizable().scaledToFit() } else { Color.clear } }
      .frame(width: size, height: size).accessibilityHidden(true)
  }
}

/// Pictures that stand in a line of text, drawn once for each text size.
@MainActor
private enum T3Glyphs {
  private static var drawn: [String: Image] = [:]

  private static let marks: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.countLimit = 128
    return cache
  }()

  static func project(_ glyph: String, ink: Color?, points: CGFloat) -> Image? {
    let key = "\(points):\(ink?.description ?? "emoji"):\(glyph)" as NSString
    if let known = marks.object(forKey: key) { return Image(uiImage: known) }
    let renderer = ImageRenderer(content: T3ProjectMark(glyph: glyph, ink: ink, side: points))
    renderer.scale = 3
    guard let image = renderer.uiImage?.withRenderingMode(.alwaysOriginal) else { return nil }
    marks.setObject(image, forKey: key)
    return Image(uiImage: image)
  }

  static func github(points: CGFloat) -> Image? {
    held("github \(points)") {
      let renderer = ImageRenderer(content: NessieBrandMark(.github, points: points, tint: .black))
      renderer.scale = 3
      return renderer.uiImage?.withRenderingMode(.alwaysTemplate)
    }
  }

  /// One of the Pierre file icons T3's app ships, with the room T3 leaves on both sides of it.
  static func file(_ name: String, points: CGFloat) -> Image? {
    held("\(name) \(points)") {
      guard let icon = picture(name) else { return nil }
      let size = CGSize(width: 5 + points * 1.25, height: points)
      return UIGraphicsImageRenderer(size: size).image { _ in
        icon.draw(in: CGRect(x: 5, y: 0, width: points, height: points))
      }.withRenderingMode(.alwaysOriginal)
    }
  }

  static func plain(_ name: String) -> Image? { held(name) { picture(name) } }

  private static func picture(_ name: String) -> UIImage? {
    let path = nativeStrings.path(forResource: "pierre_" + name, ofType: "png")
      ?? nativeStrings.path(forResource: "pierre_default", ofType: "png")
    return path.flatMap(UIImage.init(contentsOfFile:))
  }

  private static func held(_ key: String, draw: () -> UIImage?) -> Image? {
    if let known = drawn[key] { return known }
    let image = draw().map { Image(uiImage: $0) }
    drawn[key] = image
    return image
  }
}

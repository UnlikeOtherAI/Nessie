import ImageIO
import NessieUI
import QuickLook
import SwiftUI
import UniformTypeIdentifiers

/// Markdown cut at the pictures that are attachments of this team. The words between them keep their own reader.
enum InlinePart: Hashable {
  case words(String)
  case picture(attachment: String, alt: String)

  /// Code comes first, so a picture's source inside a code block or a snippet stays what it is: code.
  private static let pattern = try? NSRegularExpression(
    pattern: #"^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|\z)"#
      + #"|(?<![\\`])(`+)(?!`)[^\n]+?(?<!`)\2(?!`)"#
      + #"|(?<!\\)!\[((?:\\.|[^\]\\\n])*)\]\(/api/attachments/([0-9a-f-]{36})\)"#,
    options: .anchorsMatchLines)

  static func read(_ markdown: String) -> [InlinePart] {
    guard markdown.contains("](/api/attachments/"), let pattern else { return [.words(markdown)] }
    let source = markdown as NSString
    var parts: [InlinePart] = []
    var cursor = 0
    func words(until end: Int) {
      let text = source.substring(with: NSRange(location: cursor, length: end - cursor))
      if !text.allSatisfy(\.isWhitespace) { parts.append(.words(text)) }
    }
    for match in pattern.matches(in: markdown, range: NSRange(location: 0, length: source.length)) {
      let attachment = match.range(at: 4)
      guard attachment.location != NSNotFound else { continue }
      words(until: match.range.location)
      let alt = source.substring(with: match.range(at: 3))
        .replacingOccurrences(of: #"\\([^\w\s])"#, with: "$1", options: .regularExpression)
      parts.append(.picture(attachment: source.substring(with: attachment), alt: alt))
      cursor = NSMaxRange(match.range)
    }
    words(until: source.length)
    return parts
  }
}

/// Markdown with its attached pictures in their places. `words` draws the text around them.
struct InlinePictures<Words: View>: View {
  let api: ChatAPI?
  let markdown: String
  @ViewBuilder let words: (String) -> Words

  var body: some View {
    let parts = InlinePart.read(markdown)
    if parts.count == 1, case .words(let text) = parts[0] {
      words(text)
    } else {
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
          switch part {
          case .words(let text): words(text)
          case .picture(let attachment, let alt): InlinePicture(api: api, attachment: attachment, alt: alt)
          }
        }
      }
    }
  }
}

/// One attached picture: at its own size up to the width of the text, and whole on a tap.
private struct InlinePicture: View {
  let api: ChatAPI?
  let attachment: String
  let alt: String
  @State private var image: UIImage?
  @State private var problem: String?
  @State private var gone = false
  @State private var attempt = 0
  @State private var preview: URL?
  private static let tallest: CGFloat = 480
  private var path: String { "/api/attachments/" + attachment }
  private var name: String { alt.trimmingCharacters(in: .whitespaces).isEmpty ? L("Image") : alt }

  var body: some View {
    Group {
      if let image {
        Button(action: open) {
          Image(uiImage: image).resizable().scaledToFit()
            .frame(maxWidth: image.size.width * image.scale, maxHeight: Self.tallest, alignment: .leading)
            .clipShape(RoundedRectangle(cornerRadius: NessieRadius.md))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(name)
      } else {
        NessieAttachmentPill(
          name: name, detail: problem ?? L("Image loading"), icon: .image,
          action: problem == nil || gone ? nil : { attempt += 1 })
      }
    }
    .task(id: attachment + String(attempt)) { await load() }
    .quickLookPreview($preview)
    .onChange(of: preview) { shown, now in
      if now == nil, let shown { try? FileManager.default.removeItem(at: shown) }
    }
  }

  private func load() async {
    guard image == nil else { return }
    problem = nil
    do {
      guard let api else { throw URLError(.userAuthenticationRequired) }
      let bytes = try await api.bytes(path)
      let decoded = await Task.detached(priority: .userInitiated) {
        ChatAvatarImages.downsample(bytes, maxPixelSize: 1600)
      }.value
      guard let decoded else { throw URLError(.cannotDecodeContentData) }
      image = decoded
    } catch {
      if Task.isCancelled { return }
      gone = [404, 410].contains((error as? ChatFailure)?.status)
      problem = gone ? L("Image removed") : L("Could not load the picture. Tap to try again.")
    }
  }

  private func open() {
    Task {
      guard let api, let bytes = try? await api.bytes(path),
        let source = CGImageSourceCreateWithData(bytes as CFData, nil),
        let type = CGImageSourceGetType(source).flatMap({ UTType($0 as String) })
      else { return }
      let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        .appendingPathExtension(type.preferredFilenameExtension ?? "png")
      do {
        try bytes.write(to: file, options: .completeFileProtection)
        preview = file
      } catch { try? FileManager.default.removeItem(at: file) }
    }
  }
}

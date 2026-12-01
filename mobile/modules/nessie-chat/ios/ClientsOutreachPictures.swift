import SwiftUI

struct ReachPictures: View {
  let api: ChatAPI
  @Binding var words: String
  let editable: Bool
  private var pictures: [ReachPicture] { ReachPicture.read(words) }
  var body: some View {
    ForEach(pictures) { picture in
      ReachPictureControl(api: api, picture: picture, editable: editable) { markup in
        let source = words as NSString
        guard NSMaxRange(picture.range) <= source.length, source.substring(with: picture.range) == picture.original else { return }
        words = source.replacingCharacters(in: picture.range, with: markup)
      }
    }
  }
}

private struct ReachPicture: Identifiable {
  let range: NSRange
  let attachment: String
  let alt: String
  let href: String
  let play: Bool
  let original: String
  var id: String { "\(range.location):" + original }

  static func read(_ words: String) -> [Self] {
    let image = #"!\[((?:\\.|[^\]\\\n])*)\]\(/api/attachments/([a-fA-F0-9-]{36})(#play)?\)"#
    let linked = #"\["# + image + #"\]\((<[^>\n]+>|(?:\\.|[^()\\\s]|\([^()\s]*\))+)\)"#
    let source = words as NSString
    var rows: [Self] = []
    for (pattern, withLink) in [(linked, true), (image, false)] {
      guard let regex = try? NSRegularExpression(pattern: pattern) else { continue }
      for match in regex.matches(in: words, range: NSRange(location: 0, length: source.length)) {
        if rows.contains(where: { NSIntersectionRange($0.range, match.range).length > 0 }) { continue }
        let attachment = source.substring(with: match.range(at: 2))
        guard UUID(uuidString: attachment) != nil else { continue }
        let href = withLink ? source.substring(with: match.range(at: 4)).trimmingCharacters(in: CharacterSet(charactersIn: "<>")) : ""
        let alt = source.substring(with: match.range(at: 1))
          .replacingOccurrences(of: #"\\([\\\x60*_\[\]<>])"#, with: "$1", options: .regularExpression)
        rows.append(.init(range: match.range, attachment: attachment, alt: alt, href: href,
          play: match.range(at: 3).location != NSNotFound, original: source.substring(with: match.range)))
      }
    }
    return rows.sorted { $0.range.location < $1.range.location }
  }
}

private struct ReachPictureControl: View {
  let api: ChatAPI
  let picture: ReachPicture
  let editable: Bool
  let write: (String) -> Void
  @State private var image: UIImage?
  @State private var alt = ""
  @State private var href = ""
  @State private var play = false
  var valid: Bool {
    if href.isEmpty { return true }
    guard !href.contains(where: { $0.isWhitespace || "<>\\".contains($0) }) else { return false }
    if href.hasPrefix("/documents/") { return true }
    return URL(string: href)?.scheme.map { ["https", "http", "mailto", "tel"].contains($0.lowercased()) } == true
  }
  var body: some View {
    VStack(alignment: .leading) {
      if let image {
        Image(uiImage: image).resizable().scaledToFit().frame(maxHeight: 160)
          .accessibilityLabel(picture.alt).overlay {
            if picture.play { Image(systemName: "play.circle.fill").font(.largeTitle).foregroundStyle(.white).shadow(radius: 3) }
          }
      }
      if editable {
        DisclosureGroup(reachText("p.pictureActions")) {
          TextField(reachText("p.describePicture"), text: $alt)
          TextField(reachText("p.pictureLinkField"), text: $href).keyboardType(.URL).textInputAutocapitalization(.never)
          Toggle(reachText("p.playButton"), isOn: $play).disabled(href.isEmpty)
          Button(reachText("t.variant.save")) { save() }.disabled(!valid || alt.count > 300 || href.count > 2000)
          Button(reachText("p.removePicture"), role: .destructive) { write("") }
        }
      }
    }.task(id: picture.id) {
      alt = picture.alt; href = picture.href; play = picture.play
      if let bytes = try? await api.bytes("/api/attachments/" + picture.attachment + "/thumbnail"), !Task.isCancelled {
        image = UIImage(data: bytes)
      }
    }
  }
  private func save() {
    let escaped = alt.reduce(into: "") { result, character in
      if "\\\u{0060}*_[]<>".contains(character) { result.append("\\") }
      result.append(character.isNewline ? " " : character)
    }
    let src = "/api/attachments/" + picture.attachment + (play && !href.isEmpty ? "#play" : "")
    let markup = "![" + escaped + "](" + src + ")"
    let link = href.contains("(") || href.contains(")") ? "<" + href + ">" : href
    write(link.isEmpty ? markup : "[" + markup + "](" + link + ")")
  }
}

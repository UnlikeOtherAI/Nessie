import NessieUI
import PhotosUI
import SwiftUI
import UIKit

/// What is being put into a line of the editor.
enum DocsInsertion: Equatable {
  /// The line, and the words the link takes the place of.
  case documentLink([Int], NSRange)
  /// An empty path puts the picture at the end.
  case picture([Int])
}

extension Array where Element == DocsBlock {
  mutating func docsAddPicture(after path: [Int], source: String) {
    let picture = DocsBlock.image(source: source, alternate: "", title: "")
    guard !path.isEmpty else { return append(picture) }
    docsSiblings(of: path) { blocks, index in blocks.insert(picture, at: index + 1) }
  }
}

enum DocsPicture {
  private static let longestSide: CGFloat = 1_600

  /// A photo as the data a document carries itself, scaled down so the document stays within its limit.
  static func source(_ data: Data) -> String? {
    guard let jpeg = jpeg(data) else { return nil }
    let source = "data:image/jpeg;base64," + jpeg.base64EncodedString()
    return DocsHTMLReader.isEmbeddedPicture(source) ? source : nil
  }

  /// A photo no larger than a page needs it.
  static func jpeg(_ data: Data) -> Data? {
    guard let image = UIImage(data: data) else { return nil }
    let scale = min(1, longestSide / max(image.size.width, image.size.height, 1))
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.85) { context in
      UIColor.white.setFill()
      context.fill(CGRect(origin: .zero, size: size))
      image.draw(in: CGRect(origin: .zero, size: size))
    }
  }
}

/// The photo picker and the search for a document to link.
struct DocsInsertSheets: ViewModifier {
  @ObservedObject var session: DocsEditorSession
  @Binding var inserting: DocsInsertion?
  @Binding var selection: NSRange

  @State private var photo: PhotosPickerItem?
  @State private var picturePath: [Int] = []
  @State private var picking = false
  @State private var query = ""
  @State private var hits: [DocsSearchHit] = []
  @State private var searching = false
  @State private var toast: NessieToast?

  func body(content: Content) -> some View {
    content
      .nessieSheet(docsText("link.document"), isPresented: linking, size: .medium) { search.nessiePageMargin() }
      .photosPicker(isPresented: $picking, selection: $photo, matching: .images)
      .nessieToast($toast)
      .onChange(of: inserting) { _, value in
        guard case .picture(let path) = value else { return }
        picturePath = path
        inserting = nil
        picking = true
      }
      .onChange(of: photo) { _, item in
        if let item { Task { await add(item) } }
      }
      .task(id: query) { await read() }
  }

  private var linking: Binding<Bool> {
    Binding(
      get: { if case .documentLink = inserting { return true } else { return false } },
      set: { if !$0, case .documentLink = inserting { inserting = nil } })
  }

  private var trimmed: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

  private var search: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieSearchField(text: $query, placeholder: docsText("wikilink.suggestions"))
      if trimmed.isEmpty {
        Text(docsText("wikilink.searchPrompt")).nessieText(.footnote, .inkMuted)
      } else if searching {
        NessieSpinner(docsText("wikilink.searching"))
      }
      ForEach(hits) { hit in
        NessieLink(hit.page["title"].text, icon: .document) { link(hit.page["title"].text, hit.id) }
      }
      if !trimmed.isEmpty {
        NessieLink(docsText("wikilink.linkUncreated", ["title": trimmed]), icon: .plus) { link(trimmed, "") }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func link(_ title: String, _ pageID: String) {
    guard case .documentLink(let path, let range) = inserting else { return }
    let caret = session.edit { blocks in
      blocks.docsRuns(path) { $0.docsWikilink(range, title: title, pageID: pageID) }
    }
    if let caret { selection = NSRange(location: caret, length: 0) }
    query = ""
    hits = []
    inserting = nil
  }

  @MainActor private func read() async {
    let words = trimmed
    hits = []
    searching = false
    guard !words.isEmpty else { return }
    try? await Task.sleep(for: .milliseconds(200))
    guard !Task.isCancelled else { return }
    searching = true
    let body: [String: Any] = ["query": words, "mode": "keyword", "limit": 6]
    // A search that fails still leaves the link to a page not written yet.
    let found = try? await session.api.get("/api/v1/knowledge/search", "POST", body)
    guard !Task.isCancelled else { return }
    hits = (found?.items ?? []).map { DocsSearchHit(page: $0["page"], snippet: "") }.filter { !$0.id.isEmpty }
    searching = false
  }

  @MainActor private func add(_ item: PhotosPickerItem) async {
    photo = nil
    let data = try? await item.loadTransferable(type: Data.self)
    let source = await Task.detached { data.flatMap(DocsPicture.source) }.value
    guard let source else {
      toast = NessieToast(docsText("picture.failed"))
      return
    }
    session.edit { $0.docsAddPicture(after: picturePath, source: source) }
  }
}

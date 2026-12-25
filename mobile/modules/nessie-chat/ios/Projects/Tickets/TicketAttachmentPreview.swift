import NessieUI
import OSLog
import PDFKit
import QuickLook
import SwiftUI

/// The system's viewer, for a file the library's preview does not draw.
private struct TicketQuickLook: UIViewControllerRepresentable {
  let url: URL

  final class Source: NSObject, QLPreviewControllerDataSource {
    let url: URL
    init(_ url: URL) { self.url = url }
    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
      url as NSURL
    }
  }

  func makeCoordinator() -> Source { Source(url) }

  func makeUIViewController(context: Context) -> QLPreviewController {
    let controller = QLPreviewController()
    controller.dataSource = context.coordinator
    return controller
  }

  func updateUIViewController(_ controller: QLPreviewController, context: Context) {}
}

/// A file opened from the ticket, read through the signed-in session into a private folder that goes
/// away with the preview. A picture is shown as it is, a document with pages one page at a time, sound and
/// video play, and anything else opens in the system's viewer.
struct TicketAttachmentPreview: View {
  let api: ChatAPI
  let file: ChatValue

  @State private var image: UIImage?
  @State private var document: PDFDocument?
  @State private var page = 1
  @State private var count = 1
  @State private var failed = false
  @State private var other: URL?
  @State private var retries = 0
  @State private var folder: URL?

  private var name: String { file["filename"].text }
  private var mime: String { file["mime"].text.lowercased() }
  private var played: NessieMediaKind? { mediaKind(name: name, mime: mime) }
  private var isPicture: Bool { mime.hasPrefix("image/") }
  private var isPages: Bool { mime == "application/pdf" || name.lowercased().hasSuffix(".pdf") }

  var body: some View {
    Group {
      if let played {
        MediaFileView(
          api: api, file: MediaFile(name: name, kind: played, place: .server(file["downloadPath"].text), mime: mime),
          eager: true
        )
        .nessiePageMargin()
        .frame(maxHeight: .infinity, alignment: .top)
      } else if let other {
        TicketQuickLook(url: other).ignoresSafeArea()
      } else {
        NessieAttachmentPreview(
          title: name, image: image, loadingLabel: L("Loading…"),
          error: failed ? ticketsText("attachments.downloadError", ["name": name]) : nil,
          onRetry: { retries += 1 }, page: page, pageCount: count, onPageChange: { page = $0 }
        )
        .aspectRatio(1, contentMode: .fit)
        .task(id: page) { await render() }
      }
    }
    .task(id: retries) { if played == nil { await load() } }
    .onDisappear { clean() }
  }

  private func load() async {
    clean()
    failed = false
    do {
      let made = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
      try FileManager.default.createDirectory(at: made, withIntermediateDirectories: true)
      folder = made
      let leaf = (name as NSString).lastPathComponent
      let url = made.appendingPathComponent(leaf.isEmpty || leaf == "." || leaf == ".." ? file.id : leaf)
      try await api.download(file["downloadPath"].text, to: url)
      try Task.checkCancellation()
      guard api.isActive else { return }
      if isPages {
        document = PDFDocument(url: url)
      } else if isPicture {
        image = Self.picture(url)
      } else {
        other = url
      }
      guard document != nil || image != nil || other != nil else { throw URLError(.cannotDecodeContentData) }
      await render()
    } catch {
      if error is CancellationError || !api.isActive { return }
      clean()
      failed = true
    }
  }

  /// One page at a time, sized for a screen, so a long document is never held whole.
  private func render() async {
    guard let document, isPages else { return }
    count = max(1, document.pageCount)
    let number = min(max(1, page), count)
    guard let sheet = document.page(at: number - 1) else {
      image = nil
      return
    }
    let box = sheet.bounds(for: .mediaBox)
    let longest = max(box.width, box.height)
    guard longest > 0 else { return }
    let edge: CGFloat = 1600
    let scale = edge / longest
    image = sheet.thumbnail(of: CGSize(width: box.width * scale, height: box.height * scale), for: .mediaBox)
  }

  private static let log = Logger(subsystem: "com.unlikeotherai.nessie", category: "projects")

  private func clean() {
    guard let folder else { return }
    self.folder = nil
    image = nil
    document = nil
    other = nil
    do {
      try FileManager.default.removeItem(at: folder)
    } catch {
      // Nothing here can retry it, and the system empties its own temporary folder in time.
      Self.log.error("A previewed attachment was not removed: \(error.localizedDescription, privacy: .public)")
    }
  }

  private static func picture(_ url: URL) -> UIImage? {
    let options = [
      kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 2048,
      kCGImageSourceCreateThumbnailWithTransform: true,
    ] as CFDictionary
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options) else { return nil }
    return UIImage(cgImage: image)
  }
}

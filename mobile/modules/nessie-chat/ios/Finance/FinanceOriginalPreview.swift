import NessieUI
import PDFKit
import SwiftUI

/// Decode only one bounded page at a time. The bytes sent to bookkeeping remain unchanged.
struct FinanceOriginalPreview: View {
  let file: ReceiptSource
  @State private var page = 1
  @State private var count = 1
  @State private var image: UIImage?
  @State private var failed = false

  var body: some View {
    NessieAttachmentPreview(
      title: file.filename, image: image, loadingLabel: financeCopy("cash.loading"),
      error: failed ? financeCopy("cash.receiptFile") : nil,
      page: page, pageCount: count, onPageChange: { page = $0 }
    )
    .aspectRatio(1, contentMode: .fit)
    .task(id: page) {
      image = nil
      failed = false
      let source = file
      let number = page
      let result = await Task.detached(priority: .userInitiated) { Self.read(source, page: number) }.value
      guard !Task.isCancelled, number == page else { return }
      image = result.0
      count = result.1
      failed = image == nil
    }
  }

  private nonisolated static func read(_ source: ReceiptSource, page: Int) -> (UIImage?, Int) {
    if source.mime == "application/pdf" {
      guard let document = PDFDocument(data: source.bytes), !document.isLocked,
        let sheet = document.page(at: page - 1) else { return (nil, 1) }
      let bounds = sheet.bounds(for: .cropBox)
      guard bounds.width > 0, bounds.height > 0, bounds.width.isFinite, bounds.height.isFinite else { return (nil, 1) }
      let ratio = 1024 / max(bounds.width, bounds.height)
      let size = CGSize(width: max(1, bounds.width * ratio), height: max(1, bounds.height * ratio))
      return (sheet.thumbnail(of: size, for: .cropBox), document.pageCount)
    }
    return (ChatAvatarImages.downsample(source.bytes, maxPixelSize: 2048), 1)
  }
}

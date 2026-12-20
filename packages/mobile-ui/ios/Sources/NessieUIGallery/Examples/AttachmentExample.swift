import NessieUI
import SwiftUI
import UIKit

// The sample supplies the active raster page as a host's PDF renderer would.
struct AttachmentExample: View {
  @State private var page = 1

  var body: some View {
    NessieAttachmentPreview(
      title: "Proof.pdf", image: Self.pageImage(page), loadingLabel: "Loading…",
      page: page, pageCount: 2, onPageChange: { page = $0 })
  }

  static func pageImage(_ page: Int) -> UIImage {
    let bounds = CGRect(x: 0, y: 0, width: 240, height: 160)
    return UIGraphicsImageRenderer(size: bounds.size).image { context in
      UIColor.white.setFill()
      context.fill(bounds)
      let label = page == 1 ? "Purchase order" : "Delivery address"
      (label as NSString).draw(at: CGPoint(x: 20, y: 24), withAttributes: [
        .font: UIFont.systemFont(ofSize: 20), .foregroundColor: UIColor.black
      ])
    }
  }
}

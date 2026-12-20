import SwiftUI
import UIKit

/// Displays one local, decoded image or PDF page. The caller owns loading and access.
public struct NessieAttachmentPreview: View {
  private let title: String
  private let image: UIImage?
  private let loadingLabel: String
  private let error: String?
  private let onRetry: (() -> Void)?
  private let page: Int
  private let pageCount: Int
  private let onPageChange: (Int) -> Void

  public init(
    title: String, image: UIImage?, loadingLabel: String, error: String? = nil, onRetry: (() -> Void)? = nil,
    page: Int = 1, pageCount: Int = 1, onPageChange: @escaping (Int) -> Void = { _ in }
  ) {
    self.title = title
    self.image = image
    self.loadingLabel = loadingLabel
    self.error = error
    self.onRetry = onRetry
    self.page = page
    self.pageCount = pageCount
    self.onPageChange = onPageChange
  }

  public var body: some View {
    VStack(spacing: NessieSpace.s8) {
      Group {
        if let error {
          NessieErrorState(error, retry: onRetry)
        } else if let image {
          Image(uiImage: image).resizable().scaledToFit().accessibilityLabel(Text(title))
        } else {
          ProgressView(loadingLabel)
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      NessiePager(
        page: page, pageCount: pageCount, hasNext: page < pageCount,
        onPrevious: { onPageChange(page - 1) }, onNext: { onPageChange(page + 1) })
    }
  }
}

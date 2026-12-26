import SwiftUI
import UIKit

/// A small drawing of an email for a list or a chooser: the canvas at its wide size, from the top, as much as fits.
/// It is drawn once for a `key` and size and kept in memory, so a long list scrolls as pictures do.
///
/// A nil `page` is one still being read. Give the page when its pictures are there: a drawing is not redone for them.
public struct NessieEmailThumbnail: View {
  @Environment(\.displayScale) private var displayScale
  @Environment(\.nessiePalette) private var palette
  private let page: NessieEmailPage?
  private let key: String
  private let size: CGSize
  private let pictures: [String: UIImage]
  private let label: String?
  @State private var drawn: UIImage?

  /// Without a `label` it is hidden from a screen reader: the row beside it says what it is.
  public init(
    _ page: NessieEmailPage?, key: String, size: CGSize, pictures: [String: UIImage] = [:], label: String? = nil
  ) {
    self.page = page
    self.key = key
    self.size = size
    self.pictures = pictures
    self.label = label
  }

  private var name: String { Self.name(key, size: size, displayScale: displayScale) }

  /// Whether this drawing is still in memory: then it shows without its page, which the host need not read again.
  @MainActor public static func isKept(_ key: String, size: CGSize, displayScale: CGFloat) -> Bool {
    EmailThumbnails.kept(name(key, size: size, displayScale: displayScale)) != nil
  }

  /// Releases all cached email thumbnail bitmaps (e.g., on memory warning or backgrounding).
  @MainActor public static func clearCache() {
    EmailThumbnails.clear()
  }

  private static func name(_ key: String, size: CGSize, displayScale: CGFloat) -> String {
    key + "|\(Int(size.width))x\(Int(size.height))@\(Int(displayScale))"
  }

  public var body: some View {
    let shape = RoundedRectangle(cornerRadius: NessieRadius.md)
    ZStack {
      palette.surfaceSunken
      if let image = drawn ?? EmailThumbnails.kept(name) {
        Image(uiImage: image).resizable()
      }
    }
    .frame(width: size.width, height: size.height)
    .clipShape(shape)
    .overlay { shape.strokeBorder(palette.border, lineWidth: NessieSize.borderWidth) }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(label ?? "")
    .accessibilityAddTraits(.isImage)
    .accessibilityHidden(label == nil)
    .task(id: page == nil ? "" : name) {
      drawn = EmailThumbnails.kept(name)
      guard drawn == nil, let page else { return }
      // One drawing a turn, so a list full of them still scrolls.
      await Task.yield()
      guard !Task.isCancelled else { return }
      drawn = EmailThumbnails.draw(page, name: name, size: size, displayScale: displayScale, pictures: pictures)
    }
  }
}

@MainActor
private enum EmailThumbnails {
  private static let memory: NSCache<NSString, UIImage> = {
    let memory = NSCache<NSString, UIImage>()
    memory.countLimit = 48
    memory.totalCostLimit = 8 * 1024 * 1024
    return memory
  }()
  private static let observers: [NSObjectProtocol] = [
    NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
    ) { _ in Task { @MainActor in clear() } },
    NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
    ) { _ in Task { @MainActor in clear() } },
  ]

  static func clear() { memory.removeAllObjects() }

  static func kept(_ name: String) -> UIImage? {
    _ = observers
    return memory.object(forKey: name as NSString)
  }

  static func draw(
    _ page: NessieEmailPage, name: String, size: CGSize, displayScale: CGFloat, pictures: [String: UIImage]
  ) -> UIImage? {
    let email = EmailPage(
      page: page, width: .wide, scale: emailScale(available: size.width, width: page.reach(.wide)), pictures: pictures)
      .fixedSize(horizontal: false, vertical: true)
      .frame(width: size.width, height: size.height, alignment: .top)
      .background(emailColor(page.background))
      .clipped()
    let renderer = ImageRenderer(content: email)
    renderer.scale = displayScale
    guard let image = renderer.uiImage else { return nil }
    let pixels = Int(size.width * displayScale) * Int(size.height * displayScale)
    memory.setObject(image, forKey: name as NSString, cost: pixels * 4)
    return image
  }
}

import NessieUI
import SwiftUI
import UIKit
import WebKit

/// Draws every gallery page in both built-in themes and writes each as a PNG: the pictures a
/// developer approves components from. A component page is drawn at its full height; an example
/// screen at the size of the device it runs on.
@MainActor
public enum NessieGallerySnapshots {
  private static let tallest: CGFloat = 7000

  /// The height a component page takes once it is laid out in a window.
  private final class PageHeight: @unchecked Sendable {
    var value: CGFloat = 0
  }

  /// Returns how many pictures were written. File names are `<page id>-<light|dark>.png`.
  public static func export(to folder: URL) async -> Int {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    guard let scene = scenes.first else { return 0 }
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var written = 0
    for (name, theme) in [("light", NessieTheme.light), ("dark", NessieTheme.dark)] {
      for page in NessieGallery.pages {
        let image = await draw(page, theme: theme, in: scene)
        let file = folder.appendingPathComponent("\(page.id)-\(name).png")
        if let data = image.pngData(), (try? data.write(to: file)) != nil { written += 1 }
      }
    }
    return written
  }

  private static func draw(_ page: NessieGalleryPage, theme: NessieTheme, in scene: UIWindowScene) async -> UIImage {
    let screen = scene.screen.bounds.size
    let window = UIWindow(windowScene: scene)
    window.overrideUserInterfaceStyle = theme.content.scheme == .dark ? .dark : .light
    var size = screen
    switch page.kind {
    case .components:
      // The page is laid out in a window taller than any page, where it reports its own height, and
      // the window is then cut to that height. Measuring before the page is in a window is off by
      // enough to squeeze a line of text out of a card.
      let measured = PageHeight()
      let sheet = VStack(alignment: .leading, spacing: NessieSpace.s16) { page.view() }
        .padding(.vertical, NessieSpace.s16)
        .frame(width: screen.width, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
        .background {
          GeometryReader { proxy in
            Color.clear
              .onAppear { measured.value = proxy.size.height }
              .onChange(of: proxy.size.height) { _, height in measured.value = height }
          }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(theme.content.surface)
        .nessieTheme(theme)
      let controller = UIHostingController(rootView: sheet)
      controller.safeAreaRegions = []
      size.height = tallest
      show(controller, in: window, size: size)
      try? await Task.sleep(nanoseconds: 300_000_000)
      size.height = measured.value > 0 ? min(measured.value.rounded(.up), tallest) : screen.height
    case .example:
      window.rootViewController = UIHostingController(rootView: NavigationStack { page.view() }.nessieTheme(theme))
    }
    show(window.rootViewController, in: window, size: size)
    try? await Task.sleep(nanoseconds: 600_000_000)
    let documents = await documentSnapshots(in: window)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 2
    let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
      if !window.drawHierarchy(in: CGRect(origin: .zero, size: size), afterScreenUpdates: true) {
        window.layer.render(in: context.cgContext)
      }
      for (frame, document) in documents { document.draw(in: frame) }
    }
    window.isHidden = true
    window.rootViewController = nil
    return image
  }

  // WebKit paints in a separate process. A UIKit hierarchy snapshot can capture
  // just the backing layer, even after the surrounding SwiftUI page has settled.
  private static func documentSnapshots(in window: UIWindow) async -> [(CGRect, UIImage)] {
    var views: [UIView] = [window]
    var documents: [(CGRect, UIImage)] = []
    while let view = views.popLast() {
      guard !view.isHidden, view.alpha > 0 else { continue }
      guard let browser = view as? WKWebView else {
        views.append(contentsOf: view.subviews)
        continue
      }
      let frame = browser.convert(browser.bounds, to: window)
      guard window.bounds.contains(frame), !frame.isEmpty else { continue }
      for _ in 0..<60 where browser.isLoading {
        try? await Task.sleep(for: .milliseconds(100))
      }
      if let image = try? await browser.takeSnapshot(configuration: nil) {
        documents.append((frame, image))
      }
    }
    return documents
  }

  private static func show(_ host: UIViewController?, in window: UIWindow, size: CGSize) {
    window.frame = CGRect(origin: .zero, size: size)
    if window.rootViewController !== host { window.rootViewController = host }
    window.isHidden = false
    window.layoutIfNeeded()
  }
}

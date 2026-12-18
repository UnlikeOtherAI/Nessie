import NessieUI
import SwiftUI
import UIKit

/// Draws every gallery page in both built-in themes and writes each as a PNG: the pictures a
/// developer approves components from. A component page is drawn at its full height; an example
/// screen at the size of the device it runs on.
@MainActor
public enum NessieGallerySnapshots {
  private static let tallest: CGFloat = 7000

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
    let host: UIViewController
    var size = screen
    switch page.kind {
    case .components:
      let sheet = VStack(alignment: .leading, spacing: NessieSpace.s16) { page.view() }
        .padding(.vertical, NessieSpace.s16)
        .frame(width: screen.width, alignment: .leading)
        .background(theme.content.surface)
        .nessieTheme(theme)
      let controller = UIHostingController(rootView: sheet)
      controller.safeAreaRegions = []
      let fitted = controller.sizeThatFits(in: CGSize(width: screen.width, height: .greatestFiniteMagnitude))
      size.height = min(max(fitted.height.rounded(.up), 200), tallest)
      host = controller
    case .example:
      host = UIHostingController(rootView: NavigationStack { page.view() }.nessieTheme(theme))
    }
    let window = UIWindow(windowScene: scene)
    window.frame = CGRect(origin: .zero, size: size)
    window.overrideUserInterfaceStyle = theme.content.scheme == .dark ? .dark : .light
    window.rootViewController = host
    window.isHidden = false
    window.layoutIfNeeded()
    try? await Task.sleep(nanoseconds: 600_000_000)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 2
    let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
      if !window.drawHierarchy(in: CGRect(origin: .zero, size: size), afterScreenUpdates: true) {
        window.layer.render(in: context.cgContext)
      }
    }
    window.isHidden = true
    window.rootViewController = nil
    return image
  }
}

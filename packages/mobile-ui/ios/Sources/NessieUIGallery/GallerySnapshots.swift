import NessieUI
import SwiftUI
import UIKit

/// Device size class and viewport dimensions used when exporting gallery snapshots.
public enum NessieSnapshotFormFactor: String, CaseIterable, Sendable {
  case phone
  case tablet

  public var size: CGSize {
    switch self {
    case .phone: CGSize(width: 390, height: 844)
    case .tablet: CGSize(width: 820, height: 1180)
    }
  }

  var horizontalSizeClass: UIUserInterfaceSizeClass {
    self == .tablet ? .regular : .compact
  }
}

/// Draws every gallery page in both built-in themes and both form factors (phone and tablet) and
/// writes each as a PNG: the pictures a developer reviews and approves components from. A component
/// page is drawn at its full height; an example screen at the target phone or tablet viewport size.
@MainActor
public enum NessieGallerySnapshots {
  private static let tallest: CGFloat = 7000
  /// The tallest part of a page drawn at once. UIKit cannot draw a window past the size of a GPU
  /// texture (8192 pixels, about 2700 points on a phone), so a longer page is drawn in parts.
  private static let tallestPart: CGFloat = 2000
  private static let tallExampleHeights: [String: CGFloat] = [
    "example-overlay-states": 1280
  ]

  /// The height a component page takes once it is laid out in a window.
  private final class PageHeight: @unchecked Sendable {
    var value: CGFloat = 0
  }

  /// Returns how many pictures were written, or 0 if any export failed.
  /// File names are `<formFactor>/<page id>-<light|dark>.png` (`phone/` and `tablet/`).
  public static func export(
    to folder: URL,
    formFactors: [NessieSnapshotFormFactor] = NessieSnapshotFormFactor.allCases
  ) async -> Int {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    guard let scene = scenes.first else { return 0 }
    var written = 0
    for formFactor in formFactors {
      let target = folder.appendingPathComponent(formFactor.rawValue, isDirectory: true)
      do {
        try FileManager.default.createDirectory(at: target, withIntermediateDirectories: true)
      } catch {
        print("NESSIE_SNAPSHOT_ERROR failed creating \(target.path): \(error)")
        return 0
      }
      for (name, theme) in [("light", NessieTheme.light), ("dark", NessieTheme.dark)] {
        for page in NessieGallery.pages {
          let file = target.appendingPathComponent("\(page.id)-\(name).png")
          guard let image = await draw(page, theme: theme, formFactor: formFactor, in: scene) else {
            print("NESSIE_SNAPSHOT_ERROR failed drawing \(file.lastPathComponent)")
            return 0
          }
          guard let data = image.pngData() else {
            print("NESSIE_SNAPSHOT_ERROR failed encoding \(file.lastPathComponent)")
            return 0
          }
          do {
            try data.write(to: file)
            written += 1
          } catch {
            print("NESSIE_SNAPSHOT_ERROR failed writing \(file.path): \(error)")
            return 0
          }
        }
      }
    }
    return written
  }

  private static func draw(
    _ page: NessieGalleryPage, theme: NessieTheme, formFactor: NessieSnapshotFormFactor, in scene: UIWindowScene
  ) async -> UIImage? {
    let viewport = formFactor.size
    let window = UIWindow(windowScene: scene)
    window.overrideUserInterfaceStyle = theme.content.scheme == .dark ? .dark : .light
    window.traitOverrides.horizontalSizeClass = formFactor.horizontalSizeClass
    var size = viewport
    if page.kind == .components {
      let measured = PageHeight()
      let sheet = VStack(alignment: .leading, spacing: NessieSpace.s16) { page.view() }
        .padding(.vertical, NessieSpace.s16)
        .frame(width: viewport.width, alignment: .leading)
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
      size.height = measured.value > 0 ? min(measured.value.rounded(.up), tallest) : viewport.height
    } else {
      if let tall = tallExampleHeights[page.id] { size.height = max(size.height, tall) }
      window.rootViewController = UIHostingController(rootView: NavigationStack { page.view() }.nessieTheme(theme))
    }
    show(window.rootViewController, in: window, size: size)
    try? await Task.sleep(nanoseconds: 600_000_000)
    let image = await picture(of: window, size: size)
    window.isHidden = true
    window.rootViewController = nil
    return image
  }

  /// Draws the window from top to bottom, one part at a time. Returns nil when UIKit cannot draw a
  /// part: drawing the layers instead would leave out the system's own knobs and selections.
  private static func picture(of window: UIWindow, size: CGSize) async -> UIImage? {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 2
    // sRGB, like the Android pictures: a wide-gamut file loses its colours when it is made smaller.
    format.preferredRange = .standard
    var parts: [(top: CGFloat, image: UIImage)] = []
    if size.height > tallestPart, let host = window.rootViewController {
      window.rootViewController = nil
      let frame = UIViewController()
      frame.addChild(host)
      frame.view.addSubview(host.view)
      host.didMove(toParent: frame)
      window.rootViewController = frame
    }
    for top in stride(from: 0, to: size.height, by: tallestPart) {
      let part = CGSize(width: size.width, height: min(tallestPart, size.height - top))
      if size.height > tallestPart, let frame = window.rootViewController {
        show(frame, in: window, size: part)
        frame.children.first?.view.frame = CGRect(x: 0, y: -top, width: size.width, height: size.height)
        window.layoutIfNeeded()
        try? await Task.sleep(nanoseconds: 300_000_000)
      }
      var drawn = false
      let image = UIGraphicsImageRenderer(size: part, format: format).image { _ in
        drawn = window.drawHierarchy(in: CGRect(origin: .zero, size: part), afterScreenUpdates: true)
      }
      guard drawn else { return nil }
      parts.append((top, image))
    }
    return UIGraphicsImageRenderer(size: size, format: format).image { _ in
      for part in parts { part.image.draw(at: CGPoint(x: 0, y: part.top)) }
    }
  }

  private static func show(_ host: UIViewController?, in window: UIWindow, size: CGSize) {
    window.frame = CGRect(origin: .zero, size: size)
    if window.rootViewController !== host { window.rootViewController = host }
    window.isHidden = false
    window.layoutIfNeeded()
  }
}

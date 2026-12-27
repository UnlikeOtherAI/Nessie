import Foundation
import UIKit

/// Renders 24x24 `@scale` project shortcut icons directly via `UIGraphicsImageRenderer` for
/// `UITabBarItem` (avatar photo, emoji, or folder glyph + corner shortcut arrow badge).
@MainActor
public final class ProjectTabIconRenderer {
  private var cache: [String: UIImage] = [:]
  private var inFlight: Set<String> = []

  public init() {}

  public func clearCache() {
    cache.removeAll()
  }

  public func icon(
    for project: ShortcutProject,
    ink: UIColor,
    muted: UIColor,
    surface: UIColor,
    http: SessionHTTPClient,
    onLoaded: @escaping () -> Void
  ) -> UIImage {
    let key = "\(project.id)|\(project.avatarAttachmentId ?? "")|"
      + "\(project.avatarEmoji ?? "")|\(ink.hash)|\(surface.hash)"
    if let cached = cache[key] { return cached }
    if let attachment = project.avatarAttachmentId, !attachment.isEmpty, !inFlight.contains(key) {
      inFlight.insert(key)
      Task { [weak self] in
        defer { self?.inFlight.remove(key) }
        let encoded = ScreenBarRoutes.encodePathSegment(attachment)
        guard let (data, resp) = try? await http.send("/api/attachments/\(encoded)"),
              (200...299).contains(resp.statusCode),
              let photo = UIImage(data: data) else { return }
        guard let self else { return }
        self.cache[key] = Self.draw(photo: photo, emoji: nil, ink: ink, muted: muted, surface: surface)
        onLoaded()
      }
    }
    let fallback = Self.draw(photo: nil, emoji: project.avatarEmoji, ink: ink, muted: muted, surface: surface)
    if project.avatarAttachmentId == nil { cache[key] = fallback }
    return fallback
  }

  private static func draw(
    photo: UIImage?,
    emoji: String?,
    ink: UIColor,
    muted: UIColor,
    surface: UIColor
  ) -> UIImage {
    let size = CGSize(width: 24, height: 24)
    let renderer = UIGraphicsImageRenderer(size: size)
    let img = renderer.image { ctx in
      let rect = CGRect(origin: .zero, size: size)
      if let photo {
        ctx.cgContext.saveGState()
        UIBezierPath(roundedRect: rect, cornerRadius: 7).addClip()
        let scale = max(size.width / photo.size.width, size.height / photo.size.height)
        let drawSize = CGSize(width: photo.size.width * scale, height: photo.size.height * scale)
        let origin = CGPoint(x: (size.width - drawSize.width) / 2, y: (size.height - drawSize.height) / 2)
        photo.draw(in: CGRect(origin: origin, size: drawSize))
        ctx.cgContext.restoreGState()
      } else if let emoji, !emoji.isEmpty {
        let attrs: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 18)]
        let str = NSAttributedString(string: emoji, attributes: attrs)
        let strSize = str.size()
        str.draw(at: CGPoint(x: (size.width - strSize.width) / 2, y: (size.height - strSize.height) / 2))
      } else {
        let cfg = UIImage.SymbolConfiguration(pointSize: 17, weight: .medium)
        if let folder = UIImage(systemName: "folder", withConfiguration: cfg)?
          .withTintColor(muted, renderingMode: .alwaysOriginal) {
          let sz = folder.size
          let drawRect = CGRect(
            x: (size.width - sz.width) / 2, y: (size.height - sz.height) / 2, width: sz.width, height: sz.height
          )
          folder.draw(in: drawRect)
        }
      }
      // Corner shortcut badge
      let badgeRect = CGRect(x: 15.5, y: 15.5, width: 8.5, height: 8.5)
      let badgePath = UIBezierPath(roundedRect: badgeRect, cornerRadius: 2.2)
      surface.setFill()
      badgePath.fill()
      muted.withAlphaComponent(0.4).setStroke()
      badgePath.lineWidth = 0.6
      badgePath.stroke()

      let arrowCfg = UIImage.SymbolConfiguration(pointSize: 5.5, weight: .bold)
      if let arrow = UIImage(systemName: "arrow.up.right", withConfiguration: arrowCfg)?
        .withTintColor(ink, renderingMode: .alwaysOriginal) {
        let s = arrow.size
        arrow.draw(in: CGRect(
          x: badgeRect.midX - s.width / 2, y: badgeRect.midY - s.height / 2, width: s.width, height: s.height
        ))
      }
    }
    return img.withRenderingMode(.alwaysOriginal)
  }
}

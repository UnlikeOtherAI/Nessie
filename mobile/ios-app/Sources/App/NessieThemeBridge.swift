import NessieUI
import SwiftUI
import UIKit

/// Converts `ShellChrome.Presentation` into a `NessieTheme` and provides CSS color parsing
/// for UIKit chrome (`UITabBar`, `UIColor`, status bar).
public enum NessieThemeBridge {
  public static func theme(for presentation: ShellChrome.Presentation, locale: String) -> NessieTheme {
    let surfaceCSS = nonEmpty(presentation.chatColors["surface"]) ?? presentation.background
    let isDarkSurface = !ThemeColorMath.isLightColor(surfaceCSS)
    let base: NessieTheme = isDarkSurface ? .dark : .light

    let content = base.content.applying(compact([
      .surface: surfaceCSS,
      .surfaceRaised: presentation.chatColors["controlSurface"],
      .surfacePressed: presentation.chatColors["controlPressed"],
      .ink: nonEmpty(presentation.chatColors["text"]) ?? presentation.phoneText,
      .inkMuted: nonEmpty(presentation.chatColors["textMuted"]) ?? presentation.phoneTextMuted,
      .divider: presentation.chatColors["divider"],
      .border: presentation.chatColors["divider"],
      .accent: nonEmpty(presentation.chatColors["contentAccent"]) ?? presentation.accent,
      .onAccent: nonEmpty(presentation.chatColors["contentOnAccent"]) ?? presentation.phoneOnAccent,
      .accentSoft: presentation.chatColors["contentSelection"],
      .link: nonEmpty(presentation.chatColors["link"]) ?? presentation.strongAccent,
      .dangerText: presentation.chatColors["danger"],
      .danger: presentation.chatColors["dangerFill"],
      .warningText: presentation.chatColors["warning"],
      .warning: presentation.chatColors["warningFill"],
      .success: presentation.chatColors["success"],
    ]))

    let listCSS = presentation.listSurface ?? presentation.chromeSurface
    let navigation = base.navigation.applying(compact([
      .surface: listCSS,
      .ink: presentation.listText ?? presentation.phoneText,
      .inkMuted: presentation.listTextMuted ?? presentation.phoneTextMuted,
      .accent: presentation.accent,
      .onAccent: presentation.phoneOnAccent,
      .divider: presentation.chatColors["navDivider"],
    ]))

    let bar = base.bar.applying(compact([
      .surface: presentation.phoneHeaderSurface,
      .ink: presentation.phoneHeaderText,
      .inkMuted: presentation.inactive,
      .accent: presentation.accent,
      .onAccent: presentation.phoneOnAccent,
      .link: presentation.accent,
    ]))

    return NessieTheme(content: content, navigation: navigation, bar: bar, look: base.look)
  }

  public static func uiColor(_ css: String?, fallback: UIColor = .label) -> UIColor {
    guard let css, let rgb = ThemeColorMath.parseRGB(css) else { return fallback }
    return UIColor(red: rgb.r, green: rgb.g, blue: rgb.b, alpha: rgb.a)
  }

  public static func tabBarTints(
    presentation: ShellChrome.Presentation,
    dockOverList: Bool
  ) -> (active: UIColor, inactive: UIColor) {
    let dockSurface: String
    if dockOverList {
      dockSurface = nonEmpty(presentation.listSurface)
        ?? nonEmpty(presentation.chromeSurface) ?? presentation.background
    } else {
      dockSurface = nonEmpty(presentation.chatColors["surface"]) ?? presentation.background
    }
    let dark = !ThemeColorMath.isLightColor(dockSurface)
    let defaultInk = dark ? "#ffffff" : "#1d1c1d"
    let fallbackText: String
    if dockOverList {
      fallbackText = nonEmpty(presentation.listText) ?? nonEmpty(presentation.phoneHeaderText) ?? defaultInk
    } else {
      fallbackText = nonEmpty(presentation.chatColors["text"])
        ?? nonEmpty(presentation.phoneText) ?? nonEmpty(presentation.phoneHeaderText) ?? defaultInk
    }
    let preferredActive: String
    if dockOverList {
      preferredActive = presentation.accent
    } else if dark {
      preferredActive = nonEmpty(presentation.chatColors["contentAccent"]) ?? presentation.accent
    } else {
      preferredActive = nonEmpty(presentation.chatColors["contentAccent"])
        ?? nonEmpty(presentation.strongAccent) ?? presentation.accent
    }
    let preferredInactive: String
    if dockOverList {
      preferredInactive = nonEmpty(presentation.listTextMuted) ?? presentation.inactive
    } else {
      preferredInactive = nonEmpty(presentation.chatColors["textMuted"])
        ?? nonEmpty(presentation.phoneTextMuted) ?? presentation.inactive
    }
    let activeHex = ThemeColorMath.readableForeground(
      on: dockSurface, preferred: preferredActive, fallback: fallbackText
    )
    let inactiveHex = ThemeColorMath.readableForeground(
      on: dockSurface, preferred: preferredInactive, fallback: fallbackText
    )
    return (uiColor(activeHex), uiColor(inactiveHex))
  }

  private static func nonEmpty(_ value: String?) -> String? {
    guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
    return trimmed
  }

  private static func compact(_ raw: [NessieColorRole: String?]) -> [NessieColorRole: String] {
    var out: [NessieColorRole: String] = [:]
    for (k, v) in raw {
      if let v, !v.isEmpty { out[k] = v }
    }
    return out
  }
}

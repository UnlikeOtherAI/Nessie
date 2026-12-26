import NessieUI
import SwiftUI

extension ConversationRules {
  static func icon(_ source: String) -> NessieIconName? {
    switch source {
    case "schedule": .calendarClock
    case "event": .zap
    case "project": .checklist
    case "workflow": .automations
    case "crm_watches": .eye
    case "newsletter_subscribers": .newsletter
    case "manual": .play
    default: nil
    }
  }
}

extension View {
  /// Gives the design system's components the app's colours and words.
  func nessieAppearance(_ palette: ChatPalette) -> some View {
    environment(\.nessieStrings, palette.conversationStrings).nessieTheme(palette.conversationTheme)
  }
}

extension ChatPalette {
  var conversationTheme: NessieTheme {
    var theme = NessieTheme.builtIn(contentScheme)
    theme.content.surface = surface
    theme.content.surfaceRaised = controlSurface
    theme.content.surfacePressed = controlPressed
    theme.content.ink = text
    theme.content.inkMuted = textMuted
    theme.content.inkSubtle = textMuted
    theme.content.divider = divider
    theme.content.accent = contentAccent
    theme.content.onAccent = contentOnAccent
    theme.content.accentSoft = contentSelection
    theme.content.link = link
    theme.content.dangerText = danger
    theme.content.warningText = warning
    theme.navigation = NessieTheme.builtIn(listScheme).navigation
    theme.navigation.surface = list
    // Rows stand on the navigation itself, not on cards.
    theme.navigation.surfaceSunken = list
    theme.navigation.ink = ink
    theme.navigation.inkMuted = muted
    theme.navigation.accent = accent
    theme.navigation.onAccent = onAccent
    theme.bar = NessieTheme.builtIn(railScheme).bar
    theme.bar.surface = rail
    theme.bar.ink = railInk
    return theme
  }

  var conversationStrings: NessieStrings {
    var words = NessieStrings()
    words.retry = L("Try again")
    words.loadMore = L("Load more")
    words.loading = L("Loading…")
    words.cancel = L("Cancel")
    words.done = L("Done")
    words.close = L("Dismiss")
    words.back = L("Back")
    words.clear = L("Clear")
    words.search = L("Search")
    words.more = L("More")
    words.send = L("Send")
    words.hue = L("ui.hue")
    words.saturation = L("ui.saturation")
    words.lightness = L("ui.lightness")
    words.hexColour = L("ui.hexColour")
    words.invalidColour = L("ui.invalidColour")
    words.pictureFailed = L("ui.pictureFailed")
    return words
  }
}

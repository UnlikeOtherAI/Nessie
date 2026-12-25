import SwiftUI

/// The colour of the dot beside those words.
@MainActor func agentStatusColor(_ status: String, _ palette: ChatPalette) -> Color {
  switch status {
  case "error": return palette.danger
  case "executing", "thinking": return palette.link
  case "waiting_approval", "waiting_input": return palette.warning
  default: return palette.textMuted
  }
}

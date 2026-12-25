import NessieUI
import SwiftUI

/// The drawing of a ticket's type, the same meaning on every platform (`TASK_TYPE_ICON_MARKS` on the web).
private let ticketTypeIcons: [String: NessieIconName] = [
  "bug": .debug,
  "feature": .sparkles,
  "epic": .zap,
  "task": .squareCheck,
  "story": .bookmark,
  "chore": .tools,
  "improvement": .trendingUp,
  "question": .circleHelp,
  "risk": .shieldAlert,
  "research": .flaskConical,
  "design": .penTool,
  "release": .rocket,
]

/// The drawing of a type's mark, for a picker's option; nil when the type wears none of the known marks.
func projectsTypeIcon(_ type: ChatValue) -> NessieIconName? { ticketTypeIcons[type["icon"].text] }

/// The design system's tone nearest to a ticket type's own colour, which the web's mark wears
/// (`TaskTypeMark`): nearest by hue among the five coloured tones, and neutral for a colour that is hardly
/// coloured, nearly black or nearly white. Anything that is not `#rrggbb` is neutral too. The same rule is
/// on Android, in `ProjectTicketMarks.kt`.
func ticketTypeTone(_ hex: String) -> NessieTone {
  let digits = hex.dropFirst()
  guard hex.first == "#", digits.count == 6, digits.allSatisfy(\.isHexDigit), let value = UInt64(digits, radix: 16)
  else { return .neutral }
  let red = Double((value >> 16) & 0xff) / 255, green = Double((value >> 8) & 0xff) / 255
  let blue = Double(value & 0xff) / 255
  let high = max(red, green, blue), low = min(red, green, blue)
  let lightness = (high + low) / 2, spread = high - low
  guard spread > 0, (spread / (1 - abs(2 * lightness - 1))) >= 0.25, (0.14..<0.9).contains(lightness) else {
    return .neutral
  }
  var hue: Double
  if high == red {
    hue = 60 * ((green - blue) / spread).truncatingRemainder(dividingBy: 6)
  } else if high == green {
    hue = 60 * ((blue - red) / spread + 2)
  } else {
    hue = 60 * ((red - green) / spread + 4)
  }
  if hue < 0 { hue += 360 }
  switch hue {
  case ..<16: return .danger
  case ..<86: return .warning
  case ..<169: return .success
  case ..<209: return .info
  case ..<290: return .accent
  default: return .danger
  }
}

/// What a ticket's row starts with: its type's icon in the tone nearest its colour, or a plain grey ticket
/// when it has none.
func projectsTicketMark(_ type: ChatValue) -> NessieRowLeading {
  guard let icon = ticketTypeIcons[type["icon"].text] else { return .icon(.squareCheck, tone: .neutral) }
  return .icon(icon, tone: ticketTypeTone(type["color"].text))
}

/// A seeded type is translated; any other name is a person's own word.
func projectsTypeName(_ type: ChatValue) -> String {
  let seeded = type["systemNameKey"].text
  guard !seeded.isEmpty else { return type["name"].text }
  let key = "taskTypes.system." + seeded
  let text = projectsText(key)
  return text == key ? type["name"].text : text
}

func projectsTicketTitle(_ ticket: ChatValue) -> String {
  let title = ticket["title"].text.isEmpty ? ticket["purpose"].text : ticket["title"].text
  return title.isEmpty ? projectsText("task.untitled") : title
}

/// "Waits for 2 unfinished tickets", or nothing.
func projectsWaitingFor(_ ticket: ChatValue) -> String {
  let open = ticket["openDependencyCount"].count
  return open > 0 ? projectsCount("taskDependencies.waitingFor", open) : ""
}

/// What the ticket search is asked: words of two characters or more, or a number, a single digit included.
func projectsTicketSearchText(_ typed: String) -> String? {
  let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
  if text.count >= 2 { return text }
  guard let digit = text.first, ("1"..."9").contains(digit) else { return nil }
  return "#" + text
}

/// A dependency refusal in the reader's words; the sheet's own sentence for any other failure.
func projectsDependencyFailure(_ error: Error) -> String {
  guard let failure = error as? ChatFailure else { return projectsText("taskDependencies.saveError") }
  switch failure.code {
  case "DEPENDENCY_NOT_FOUND": return projectsText("taskDependencies.refusal.notFound")
  case "DEPENDENCY_SELF": return projectsText("taskDependencies.refusal.self")
  case "DEPENDENCY_LIMIT": return projectsText("taskDependencies.refusal.limit", ["limit": "50"])
  case "DEPENDENCY_CYCLE":
    let path = failure.details["path"].items
    let steps = path.map { $0["key"].text.isEmpty ? $0["title"].text : $0["key"].text }.filter { !$0.isEmpty }
    guard steps.count > 1, steps.count == path.count else { return projectsText("taskDependencies.refusal.cycle") }
    return projectsText("taskDependencies.refusal.cyclePath", ["path": steps.joined(separator: " → ")])
  default: return projectsText("taskDependencies.saveError")
  }
}

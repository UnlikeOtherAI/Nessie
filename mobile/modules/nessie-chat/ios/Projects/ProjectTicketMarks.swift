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

/// What a ticket's row starts with: its type's icon, or a plain grey ticket when it has none.
func projectsTicketMark(_ type: ChatValue) -> NessieRowLeading {
  guard let icon = ticketTypeIcons[type["icon"].text] else { return .icon(.squareCheck, tone: .neutral) }
  return .icon(icon, tone: .accent)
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

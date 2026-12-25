import NessieUI
import SwiftUI

/// Time so far, worded as the web does: "12s", "1:05", "1:02:03". A display tick; nothing is fetched on it.
struct ResearchElapsed: View {
  @EnvironmentObject private var palette: ChatPalette
  let since: Date

  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { tick in
      Text(Self.words(tick.date.timeIntervalSince(since)))
        .font(.footnote).monospacedDigit().foregroundStyle(palette.textMuted)
    }
  }

  static func words(_ interval: TimeInterval) -> String {
    let total = max(0, Int(interval))
    let (hours, minutes, seconds) = (total / 3600, total % 3600 / 60, total % 60)
    if hours > 0 { return String(format: "%d:%02d:%02d", hours, minutes, seconds) }
    return minutes > 0 ? String(format: "%d:%02d", minutes, seconds) : "\(seconds)s"
  }
}

/// A brief whose requester's sign-in changed: sign in again, then carry the same brief on.
struct ResearchSignInNotice: View {
  let canRetry: Bool
  let retrying: Bool
  let signOut: (() -> Void)?
  let retry: () -> Void

  var body: some View {
    NessieNotice(L("Sign in again to continue this brief."), tone: .warning) {
      if let signOut {
        NessieButton(L("Sign in again"), variant: .primary, action: signOut)
      }
      if canRetry {
        NessieButton(L("I’ve signed in again — retry"), variant: .secondary, isLoading: retrying, action: retry)
      }
    }
  }
}

struct ResearchPlanSnapshot {
  var pillars: [String]?
  var settings: [String: ChatResearchBriefView.SettingEdit] = [:]
}

/// The plan chosen on this screen, and the edits the other two were left with. One planner revision at a time.
struct ResearchPlanChoices {
  var revision = -1
  var selected = "working"
  var stored: [String: ResearchPlanSnapshot] = [:]
}

struct ResearchPlanFact {
  let id: String
  let name: String
  let value: String
}

/// Three ways to run the same research: as planned, as one section, or over another date range.
struct ResearchPlanComparison: View {
  let brief: ChatValue
  @Binding var choices: ResearchPlanChoices
  @Binding var pillars: [String]?
  @Binding var settings: [String: ChatResearchBriefView.SettingEdit]
  let facts: (ResearchPlanSnapshot) -> [ResearchPlanFact]

  @State private var expanded = false

  private static let ids = ["working", "section", "dates"]

  private var revision: Int { brief["revision"].count }
  private var selected: String { choices.revision == revision ? choices.selected : "working" }

  private var serverSections: [String] {
    brief["pillars"].items.map(\.text).filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  }

  private var offered: Bool {
    brief["revision"] != .null && !serverSections.isEmpty && serverSections.count <= 60
      && serverSections.allSatisfy { $0.count <= 400 }
  }

  private func title(_ id: String) -> String {
    switch id {
    case "section": return L("Single-section study")
    case "dates": return L("Alternative date range")
    default: return L("Working plan")
    }
  }

  /// What a plan is before anyone edits it.
  private func seed(_ id: String) -> ResearchPlanSnapshot {
    let server = brief["settings"]
    switch id {
    case "section":
      let length = server["reportLength"].text
      let detail = length == "dissertation" ? length : server["chapterDepth"].text
      return ResearchPlanSnapshot(
        pillars: Array(serverSections.prefix(1)),
        settings: [
          "chapterDepth": .string(detail == "detailed" ? "brief" : "detailed"),
          "reportLength": .string("standard")
        ])
    case "dates":
      let recency = server["recency"].text
      return ResearchPlanSnapshot(
        settings: ["recency": .string(recency.isEmpty || recency == "any" ? "month" : "any")])
    default:
      return ResearchPlanSnapshot()
    }
  }

  private func plan(_ id: String) -> ResearchPlanSnapshot {
    if id == selected { return ResearchPlanSnapshot(pillars: pillars, settings: settings) }
    return (choices.revision == revision ? choices.stored[id] : nil) ?? seed(id)
  }

  private func select(_ id: String) {
    guard id != selected else { return }
    let next = plan(id)
    if choices.revision != revision { choices = ResearchPlanChoices(revision: revision) }
    choices.stored[selected] = ResearchPlanSnapshot(pillars: pillars, settings: settings)
    choices.selected = id
    pillars = next.pillars
    settings = next.settings
  }

  var body: some View {
    if offered {
      let options = Self.ids.map { (id: $0, plan: plan($0)) }
      let described = options.map { facts($0.plan) }
      let differing = Set(described.flatMap { $0 }.filter { fact in
        described.contains { other in other.first { $0.id == fact.id }?.value != fact.value }
      }.map(\.id))
      DisclosureGroup(L("Compare research plans") + " · " + title(selected), isExpanded: $expanded) {
        ForEach(Array(options.enumerated()), id: \.element.id) { index, option in
          let sections = (option.plan.pillars ?? serverSections).filter { !$0.isEmpty }
          let shown = described[index].filter {
            $0.id == "recency" || $0.id == "languages" || differing.contains($0.id)
          }
          NessieChoiceRow(
            title(option.id),
            detail: ([L("Pillars") + ": " + sections.joined(separator: " · ")]
              + shown.map { $0.name + ": " + $0.value }).joined(separator: "\n"),
            isSelected: option.id == selected
          ) { select(option.id) }
        }
      }
    }
  }
}

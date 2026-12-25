import NessieUI
import SwiftUI

/// A new project's first step: the interview its lead agent runs, which ends in a brief, a decision log
/// and an architecture in Docs (docs/standards/project-kickoff.md). The server offers it only while the
/// project has no brief and only when starting it would work, so there is no disabled state to explain.
struct ProjectKickoffCard: View {
  let api: ChatAPI
  let projectID: String
  let kickoff: ChatValue
  let canManage: Bool
  let navigate: (String) -> Void
  let reload: () async -> Void

  private enum Work { case opening, dismissing }

  @State private var work: Work?
  @State private var failure: String?

  private var started: ChatValue { kickoff["started"] }
  private var isStarted: Bool { !started["threadId"].text.isEmpty }

  var body: some View {
    NessieCard {
      NessieCardHeader(projectsText("kickoff.title"))
      Text(
        projectsText(
          isStarted ? "kickoff.startedDescription" : "kickoff.description", ["agent": kickoff["agentName"].text])
      )
      .nessieText(.body, .inkMuted)
      .fixedSize(horizontal: false, vertical: true)
      if let failure { NessieNotice(failure, tone: .danger) }
      NessieButtonRow {
        NessieButton(
          projectsText(isStarted ? "kickoff.continue" : "kickoff.start"), variant: .primary,
          isLoading: work == .opening
        ) { Task { await open() } }
        if canManage {
          NessieButton(
            projectsText("qualityReadiness.notNeeded"), variant: .plain, isLoading: work == .dismissing
          ) { Task { await dismiss() } }
        }
      }
      .disabled(work != nil)
    }
  }

  /// The opening message is the person's own, through the door every first message takes. Its key carries
  /// everything the message depends on, as on the web, so pressing twice opens one conversation.
  @MainActor private func open() async {
    if isStarted {
      navigate(conversation(channel: started["channelId"].text, thread: started["threadId"].text))
      return
    }
    guard work == nil else { return }
    work = .opening
    failure = nil
    defer { work = nil }
    let channel = kickoff["channelId"].text
    let agent = "/api/v1/agents/" + ClientsLink.segment(kickoff["agentId"].text)
    do {
      if kickoff["needsJoin"].yes {
        _ = try await api.get("/api/v1/messaging/channels/" + ClientsLink.segment(channel) + "/join", "POST", [:])
      }
      if kickoff["needsBinding"].yes {
        _ = try await api.get(agent + "/bindings", "POST", ["channelId": channel])
      }
      let result = try await api.get(
        agent + "/conversations", "POST",
        [
          "channelId": channel,
          "clientMessageId": "project-kickoff:\(projectID):\(chatLocale().identifier(.bcp47)):\(channel)",
          "message": projectsText("kickoff.message"),
          "title": projectsText("kickoff.conversationTitle"),
        ])
      guard api.isActive else { return }
      let thread = result["conversation"].id
      guard !thread.isEmpty else { throw ChatFailure(message: projectsText("kickoff.failed")) }
      navigate(conversation(channel: channel, thread: thread))
    } catch {
      guard api.isActive else { return }
      failure = projectsText("kickoff.failed")
    }
    await reload()
  }

  @MainActor private func dismiss() async {
    guard work == nil else { return }
    work = .dismissing
    failure = nil
    defer { work = nil }
    do {
      let path = "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/quality-readiness"
      _ = try await api.get(path, "PUT", ["dismissCheckId": "project_brief"])
      await reload()
    } catch {
      guard api.isActive else { return }
      failure = projectsText("qualityReadiness.updateFailed")
    }
  }

  private func conversation(channel: String, thread: String) -> String {
    "/channels/" + ClientsLink.segment(channel) + "/threads/" + ClientsLink.segment(thread)
  }
}

/// What waits for a person: a stopped automation, an offline computer, an approval, and a ticket that
/// stopped moving with the reason (docs/standards/ticket-stalls.md). Absent while nothing does.
struct ProjectNeedsActionSection: View {
  let items: [ChatValue]
  let navigate: (String) -> Void

  var body: some View {
    if !items.isEmpty {
      NessieSection(projectsText("operationalSignals.needsAction.title")) {
        ForEach(items, id: \.id) { item in
          NessieListRow(
            item["title"].text,
            subtitle: projectsDetails(reason(item), item["detail"].text),
            meta: projectsAge(item["since"].text),
            leading: .dot(item["tone"].text == "stopped" ? .danger : .warning),
            accessory: .chevron
          ) { navigate(item["href"].text) }
        }
      }
    }
  }

  private func reason(_ item: ChatValue) -> String {
    let stall = item["reason"].text
    return projectsText(
      "operationalSignals.needsAction." + (stall.isEmpty ? "kinds." + item["kind"].text : "stalls." + stall))
  }
}

/// How long ago, in the web's short form: “now”, “5h”, “3d”.
func projectsAge(_ value: String, now: Date = Date()) -> String? {
  guard let date = chatDate(value) else { return nil }
  let hours = Int(max(0, now.timeIntervalSince(date)) / 3600)
  let days = hours / 24
  switch (hours, days) {
  case (0, _): return projectsText("navigation.meta.ageNow")
  case (..<24, _): return projectsCount("navigation.meta.ageHours", hours)
  case (_, ..<7): return projectsCount("navigation.meta.ageDays", days)
  case (_, ..<364): return projectsCount("navigation.meta.ageWeeks", days / 7)
  default: return projectsCount("navigation.meta.ageYears", max(1, days / 365))
  }
}

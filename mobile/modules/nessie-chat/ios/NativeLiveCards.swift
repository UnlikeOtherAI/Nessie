import SwiftUI

private let chatCardQueryAllowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))

func chatCardQuery(_ text: String) -> String {
  text.addingPercentEncoding(withAllowedCharacters: chatCardQueryAllowed) ?? text
}

// MARK: - A checklist an agent keeps

/// The agent's to-do for this message, read live: started steps stay visible, an untouched tail folds.
struct ProgressCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  @State private var expanded = false
  private static let pendingShown = 2

  var body: some View {
    ChatCardResource(
      api: card.api, path: "/api/todos/" + card.metadata["todoRef"]["todoId"].text, twin: card.twin,
      refresh: { ["open", "running"].contains($0["status"].text) ? 15 : nil }
    ) { todo in checklist(todo) }
  }

  private func status(_ value: String) -> String {
    switch value {
    case "pending": return L("Not started")
    case "running": return L("Running")
    case "completed": return L("Done")
    case "failed": return L("Failed")
    case "skipped": return L("Skipped")
    default: return value
    }
  }

  private func symbol(_ value: String) -> String {
    switch value {
    case "running": return "circle.dotted"
    case "completed": return "checkmark.circle.fill"
    case "failed": return "xmark.circle.fill"
    case "skipped": return "minus.circle"
    default: return "circle"
    }
  }

  private func checklist(_ todo: ChatValue) -> some View {
    let steps = todo["steps"].items
    let done = steps.filter { $0["status"].text == "completed" }.count
    let untouched = steps.filter { $0["status"].text == "pending" && $0["note"].text.isEmpty }
    let folded = Set(untouched.dropFirst(Self.pendingShown).map(\.id))
    let shown = steps.filter { !folded.contains($0.id) }
    let rest = steps.filter { folded.contains($0.id) }
    return ChatCardShell {
      ChatCardHeader(
        title: todo["title"].text, pill: todoStatus(todo["status"].text),
        tone: todo["status"].text == "completed" ? .success : .accent)
      Text(String(format: L("%1$lld of %2$lld steps completed"), Int64(done), Int64(steps.count)))
        .font(.caption).foregroundStyle(palette.textMuted)
      ForEach(shown, id: \.id) { stepRow($0) }
      if !rest.isEmpty {
        Button {
          expanded.toggle()
        } label: {
          Label(String(format: L("More steps: %lld"), Int64(rest.count)),
            systemImage: expanded ? "chevron.down" : "chevron.forward")
            .font(.caption.weight(.semibold)).foregroundStyle(palette.textMuted).frame(minHeight: 44)
        }.buttonStyle(.plain)
        if expanded { ForEach(rest, id: \.id) { stepRow($0) } }
      }
    }
  }

  private func todoStatus(_ value: String) -> String {
    switch value {
    case "open": return L("Open")
    case "running": return L("Running")
    case "completed": return L("Completed")
    case "cancelled": return L("Cancelled")
    default: return value
    }
  }

  private func counted(_ step: ChatValue) -> String? {
    let progress = step["progress"]
    guard progress.isObject else { return nil }
    let done = progress["done"].count
    var text = progress["total"] == .null
      ? (progress["unit"].text.isEmpty ? String(done) : String(done) + " " + progress["unit"].text)
      : String(format: L("%1$lld of %2$lld"), Int64(done), Int64(progress["total"].count))
    if progress["failed"].count > 0 {
      text += " · " + String(format: L("%lld failed"), Int64(progress["failed"].count))
    }
    return text
  }

  private func stepRow(_ step: ChatValue) -> some View {
    let value = step["status"].text
    let open = ["pending", "running", "failed"].contains(value)
    return HStack(alignment: .firstTextBaseline, spacing: 8) {
      Image(systemName: symbol(value)).foregroundStyle(value == "failed" ? palette.danger : palette.textMuted)
        .accessibilityLabel(status(value))
      VStack(alignment: .leading, spacing: 2) {
        Text(step["title"].text).font(.subheadline).foregroundStyle(palette.text)
        if let counted = counted(step) { Text(counted).font(.caption).foregroundStyle(palette.textMuted) }
        if open && !step["note"].text.isEmpty {
          Text(step["note"].text).font(.caption).foregroundStyle(palette.textMuted)
        }
      }
      Spacer(minLength: 0)
    }.frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
  }
}

// MARK: - DeepWater research

/// One research run, as this viewer may see it. Its report opens in Documents.
struct ResearchCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext

  var body: some View {
    ChatCardResource(
      api: card.api,
      path: "/api/integrations/products/deep-water/research-runs/" + card.metadata["researchRunRef"]["runId"].text,
      twin: card.twin,
      refresh: { ["starting", "running", "drafting"].contains($0["status"].text) ? 20 : nil }
    ) { run in content(run) }
  }

  private func label(_ status: String) -> (text: String, tone: ChatCardTone) {
    switch status {
    case "starting": return (L("Starting"), ChatCardTone.accent)
    case "drafting": return (L("Agreeing the brief"), ChatCardTone.accent)
    case "running": return (L("Researching"), ChatCardTone.accent)
    case "completed": return (L("Finished"), ChatCardTone.success)
    case "failed": return (L("Didn’t finish"), ChatCardTone.danger)
    default: return (L("Cancelled"), ChatCardTone.neutral)
    }
  }

  private func content(_ run: ChatValue) -> some View {
    let status = label(run["status"].text)
    let name = [run["title"].text, run["topic"].text].first { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    let progress = run["progress"]
    let report = run["report"]
    let sources = run["sourceCount"]
    return ChatCardShell {
      ChatCardHeader(
        eyebrow: L("Research"), title: name ?? L("Research"), pill: status.text, tone: status.tone)
      if progress.isObject && ["starting", "running"].contains(run["status"].text) {
        if progress["percent"] != .null {
          ProgressView(value: Double(progress["percent"].count), total: 100)
        }
        Text(progress["note"].text).font(.caption).foregroundStyle(palette.textMuted)
      }
      if run["status"].text == "failed", !run["failure"]["message"].text.isEmpty {
        Text(run["failure"]["message"].text).font(.caption).foregroundStyle(palette.danger)
      }
      if sources != .null {
        Text(String(format: L("Sources: %lld"), Int64(sources.count))).font(.caption)
          .foregroundStyle(palette.textMuted)
      }
      if report["spaceId"].isUUID && report["pageId"].isUUID {
        ChatCardLink(title: L("Open report")) {
          card.navigate(
            "/knowledge-base/spaces/" + report["spaceId"].text + "?pageId=" + report["pageId"].text)
        }
      }
    }
  }
}

// MARK: - A conversation, a dashboard, a table, a workflow

/// A live doorway into another conversation. It holds no state of its own.
struct ConversationCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext

  var body: some View {
    let reference = card.metadata["conversationRef"]
    ChatCardResource(
      api: card.api, path: "/api/threads/" + reference["threadId"].text + "/conversation",
      refresh: { $0["activeRun"].isObject ? 15 : 60 }
    ) { record in
      ChatCardShell {
        ChatCardDoorway(title: title(record), detail: preview(record), symbol: "bubble.left.and.bubble.right") {
          card.navigate("/channels/" + record["channel"]["id"].text + "/threads/" + record.id)
        }
        HStack(spacing: 8) {
          let state = status(record)
          ChatCardPill(text: state.text, tone: state.tone)
          Text(room(record["channel"])).font(.caption).foregroundStyle(palette.textMuted).lineLimit(1)
          if record["unreadCount"].count > 0 {
            Text(String(record["unreadCount"].count)).font(.caption.weight(.semibold))
              .foregroundStyle(palette.contentOnAccent).padding(.horizontal, 6)
              .background(palette.contentAccent, in: Capsule())
              .accessibilityLabel(String(format: L("%lld unread"), Int64(record["unreadCount"].count)))
          }
        }
      }
    }
  }

  private func title(_ record: ChatValue) -> String {
    record["titleIsDefault"].yes ? L("New conversation") : record["title"].text
  }

  private func preview(_ record: ChatValue) -> String {
    [record["activeRun"]["progressLine"].text, record["lastMessagePreview"].text]
      .first { !$0.isEmpty } ?? L("Nothing said yet")
  }

  private func room(_ channel: ChatValue) -> String {
    if channel["systemChannelType"].text == "personal_assistant" { return L("Personal Assistant") }
    if channel["type"].text == "dm" {
      return channel["label"].text.isEmpty ? L("Direct message") : channel["label"].text
    }
    let name = "#" + channel["label"].text
    return channel["projectName"].text.isEmpty ? name : name + " · " + channel["projectName"].text
  }

  private func status(_ record: ChatValue) -> (text: String, tone: ChatCardTone) {
    switch record["activeRun"]["status"].text {
    case "running": return (L("Running"), ChatCardTone.success)
    case "pending": return (L("Queued"), ChatCardTone.neutral)
    case "waiting_approval": return (L("Waiting for approval"), ChatCardTone.warning)
    case "waiting_input": return (L("Needs a reply"), ChatCardTone.warning)
    default: break
    }
    switch record["lastRunOutcome"].text {
    case "completed": return (L("Done"), ChatCardTone.neutral)
    case "failed": return (L("Failed"), ChatCardTone.danger)
    case "cancelled": return (L("Cancelled"), ChatCardTone.neutral)
    default: return (L("Not started"), ChatCardTone.neutral)
    }
  }
}

/// A dashboard an agent presented here; it opens in the conversation's own dashboard page.
struct DashboardCard: View {
  let card: ChatCardContext

  var body: some View {
    let id = card.metadata["dashboardPresentation"]["dashboardId"].text
    ChatCardResource(api: card.api, path: "/api/dashboards/" + id) { dashboard in
      ChatCardShell {
        ChatCardDoorway(title: dashboard["title"].text, detail: L("Dashboard"), symbol: "chart.bar.xaxis") {
          card.navigate(card.threadPath + "/dashboards/" + id)
        }
      }
    }
  }
}

/// A table the agent made or changed, read from the viewer's own access to it.
struct TableCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext

  var body: some View {
    let pointer = card.metadata["tableRef"]
    ChatCardResource(
      api: card.api, path: "/api/tables/" + pointer["tableId"].text, twin: card.twin
    ) { detail in
      let table = detail["table"]
      let view = detail["views"].items.first { $0.id == pointer["viewId"].text && !$0.id.isEmpty }
      ChatCardShell {
        ChatCardDoorway(title: table["name"].text, detail: L("Open table"), symbol: "tablecells") {
          let path = "/knowledge-base/tables/" + pointer["tableId"].text
          card.navigate(view.map { path + "?view=" + chatCardQuery($0.id) } ?? path)
        }
        Text(String(format: L("Rows: %lld"), Int64(table["rowCount"].count))).font(.caption)
          .foregroundStyle(palette.textMuted)
        if let view, !view["name"].text.isEmpty {
          Text(String(format: L("View: %@"), view["name"].text)).font(.caption)
            .foregroundStyle(palette.textMuted)
        }
      }
    }
  }
}

/// A saved workflow an agent proposed. The diagram itself is the web presenter's.
struct WorkflowPreviewCard: View {
  let card: ChatCardContext

  var body: some View {
    ChatCardResource(
      api: card.api, path: "/api/workflows/" + card.metadata["workflowPreview"]["workflowTemplateId"].text
    ) { workflow in
      ChatCardShell {
        ChatCardHeader(eyebrow: L("Workflow preview"), title: workflow["name"].text)
        if let open = card.openInWeb {
          ChatCardDoorway(title: L("Open in web"), symbol: "point.3.connected.trianglepath.dotted", action: open)
        }
      }
    }
  }
}

/// The messages an agent prepared for the Outbox, counted for what this viewer may see.
struct OutboxCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext

  var body: some View {
    let id = card.metadata["outboxRequestRef"]["requestId"].text
    ChatCardResource(api: card.api, path: "/api/comms/outbox/requests/" + id, twin: card.twin) { request in
      let counts = request["counts"]
      let lines = [
        (L("To review: %lld"), counts["to_review"].count), (L("Scheduled: %lld"), counts["scheduled"].count),
        (L("With the agent: %lld"), counts["with_agent"].count), (L("Sent: %lld"), counts["sent"].count),
        (L("Skipped: %lld"), counts["skipped"].count),
      ].filter { $0.1 > 0 }.map { String(format: $0.0, Int64($0.1)) }
      ChatCardShell {
        ChatCardHeader(eyebrow: L("Outbox"), title: request["title"].text)
        Text(lines.isEmpty ? L("None of these messages are yours to review.") : lines.joined(separator: " · "))
          .font(.caption).foregroundStyle(palette.textMuted)
        ChatCardLink(title: counts["to_review"].count > 0 ? L("Review in the Outbox") : L("Open in the Outbox")) {
          card.navigate("/comms/outbox?request=" + chatCardQuery(id))
        }
      }
    }
  }
}

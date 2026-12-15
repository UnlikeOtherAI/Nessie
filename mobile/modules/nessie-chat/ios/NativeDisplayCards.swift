import SwiftUI

/// What a card knows about the message it is drawn for. Every card reads its own contribution from
/// the message and the viewer's own endpoints; nothing here is copied from another message.
struct ChatCardContext {
  let api: ChatAPI
  let channel: ChatValue
  let message: ChatValue
  let navigate: (String) -> Void
  let openInWeb: (() -> Void)?

  var metadata: ChatValue { message["metadata"] }
  /// The message's own words, the twin of a card that replaces them.
  var twin: String { message["content"].text }
  var threadPath: String { "/channels/" + channel.id + "/threads/" + message["threadId"].text }
}

/// An absolute web address a card may open: http(s) only, never a script or app scheme.
func chatCardWebURL(_ text: String) -> URL? {
  guard text.utf16.count <= 2048, let url = URL(string: text), url.user == nil, url.password == nil,
    let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
    url.host?.isEmpty == false
  else { return nil }
  return url
}

/// The cards that only show something. A card that changes something belongs to
/// `NativeInteractiveChatCard`; one that cannot be drawn here hands the conversation to the web.
struct NativeDisplayCard: View {
  static let handles: Set<String> = [
    "SelectedEvidence", "MessageReference", "VoiceCall", "DashboardWidgets", "Dashboard", "Tickets",
    "RecordList", "Mail", "Specialists", "SearchResults", "Progress", "Handoff", "Conversation",
    "Outbox", "Table", "WorkflowPreview", "TicketWorkEvent", "TicketWorkStarted", "RuleReceipt"
  ]
  let card: ChatCardContext
  let component: String

  var body: some View {
    switch component {
    case "SelectedEvidence": SelectedEvidenceCard(card: card)
    case "MessageReference": MessageReferenceCard(card: card)
    case "VoiceCall": VoiceCallCard(card: card)
    case "DashboardWidgets": WebDoorwayCard(card: card, title: L("Dashboard widget"), symbol: "chart.xyaxis.line")
    case "Mail": MailDoorwayCard(card: card)
    case "Dashboard": DashboardCard(card: card)
    case "Tickets": TicketsCard(card: card)
    case "RecordList": RecordListCard(card: card)
    case "Specialists": SpecialistsCard(card: card)
    case "SearchResults": SearchResultsCard(card: card)
    case "Progress": ProgressCard(card: card)
    case "Handoff": HandoffCard(card: card)
    case "Conversation": ConversationCard(card: card)
    case "Outbox": OutboxCard(card: card)
    case "Table": TableCard(card: card)
    case "WorkflowPreview": WorkflowPreviewCard(card: card)
    case "TicketWorkStarted": TicketWorkStartedCard(card: card)
    case "RuleReceipt": RuleReceiptCard(card: card)
    default: EmptyView()
    }
  }
}

// MARK: - Cards read from the message alone

/// The period or page of a result the person selected to ask about.
private struct SelectedEvidenceCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext

  var body: some View {
    let selection = card.metadata["investigation"]["selection"]
    if selection["kind"].text == "search", let url = chatCardWebURL(selection["url"].text) {
      Link(destination: url) {
        Text(url.absoluteString).font(.caption).underline().lineLimit(1).truncationMode(.middle)
      }.foregroundStyle(palette.link)
    } else if selection["kind"].text == "chart" {
      let end = selection["endPeriod"].scalarText
      let period = end.isEmpty
        ? selection["period"].scalarText : selection["period"].scalarText + " – " + end
      Text(String(format: L("Selected period: %@"), period)).font(.caption)
        .foregroundStyle(palette.textMuted)
    }
  }
}

/// The link from a reply back to the earlier message it is about.
private struct MessageReferenceCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext

  var body: some View {
    let earlier = card.metadata["messageRef"]["messageId"].text
    let thread = card.message["threadId"].text
    Button {
      card.navigate(card.threadPath + "/replies/" + earlier)
    } label: {
      Label(L("Earlier message"), systemImage: "arrowshape.turn.up.left").font(.caption.weight(.semibold))
        .foregroundStyle(palette.textMuted).padding(.horizontal, 10).padding(.vertical, 6)
        .background(palette.controlSurface, in: Capsule()).frame(minHeight: 44)
    }.buttonStyle(.plain).disabled(UUID(uuidString: thread) == nil)
  }
}

/// The way back into a conversation an agent handed to a specialist.
private struct HandoffCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext

  var body: some View {
    let doorway = card.metadata["agentHandoffDoorway"]
    Button {
      if let path = doorway.handoffPath { card.navigate(path) }
    } label: {
      HStack(spacing: 6) {
        Image(systemName: "arrowshape.turn.up.right").accessibilityHidden(true)
        Text(doorway["targetName"].text).fontWeight(.semibold).foregroundStyle(palette.text).lineLimit(2)
        Text(L("Continue there")).foregroundStyle(palette.textMuted)
      }.font(.caption).padding(.horizontal, 12).padding(.vertical, 8)
        .background(palette.controlSurface, in: Capsule()).frame(minHeight: 44)
    }.buttonStyle(.plain)
  }
}

/// A call record: how long it ran and what was said, with the transcript below as an ordinary file.
private struct VoiceCallCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext

  private var duration: String {
    let seconds = Double(card.metadata["voiceCall"]["durationMs"].count) / 1000
    let formatter = DateComponentsFormatter()
    formatter.allowedUnits = [.hour, .minute, .second]
    formatter.unitsStyle = .abbreviated
    formatter.zeroFormattingBehavior = .dropLeading
    return formatter.string(from: seconds) ?? ""
  }

  var body: some View {
    let turns = card.metadata["voiceCall"]["turnCount"].count
    ChatCardShell {
      HStack(spacing: 8) {
        Image(systemName: "phone.fill").foregroundStyle(palette.textMuted).accessibilityHidden(true)
        ChatCardHeader(title: L("Voice call"), pill: duration.isEmpty ? nil : duration)
      }
      if turns > 0 {
        Text(String(format: L("Turns: %lld"), Int64(turns))).font(.caption).foregroundStyle(palette.textMuted)
      }
      if !card.twin.isEmpty { ChatMarkdown(text: card.twin) }
    }
  }
}

/// The receipt for an action a standing rule let through without asking.
private struct RuleReceiptCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  @State private var showsDetails = false

  var body: some View {
    let receipt = card.metadata["card"]
    let rule = receipt["rule"].text
    ChatCardShell {
      ChatCardHeader(title: receipt["headline"].text, pill: L("Always allowed"), tone: .success)
      Text(rule.isEmpty ? L("You turned off confirmation for this account.")
        : String(format: L("Allowed by what you told me: “%@”"), rule))
        .font(.caption).foregroundStyle(palette.textMuted)
      if !receipt["audience"].text.isEmpty {
        Text(receipt["audience"].text).font(.caption).foregroundStyle(palette.textMuted)
      }
      ChatCardLink(title: L("Change this")) { card.navigate("/settings/accounts") }
      if !receipt["details"].text.isEmpty {
        Button {
          showsDetails.toggle()
        } label: {
          Label(showsDetails ? L("Hide the details") : L("Show the details"),
            systemImage: showsDetails ? "chevron.down" : "chevron.forward")
            .font(.caption.weight(.semibold)).foregroundStyle(palette.textMuted).frame(minHeight: 44)
        }.buttonStyle(.plain)
        if showsDetails {
          Text(receipt["details"].text).font(.caption.monospaced()).foregroundStyle(palette.textMuted)
            .textSelection(.enabled).padding(8).frame(maxWidth: .infinity, alignment: .leading)
            .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
        }
      }
    }
  }
}

private struct MailDoorwayCard: View {
  let card: ChatCardContext

  var body: some View {
    let doorway = card.metadata["mailSurfaceDoorway"]
    if let nativePath = MailDoorwayPath.url(from: doorway) {
      ChatCardShell {
        ChatCardDoorway(
          title: L("Mail"),
          detail: L(doorway["mode"].text == "compose" ? "Open draft" : "Open in Mail"),
          symbol: "envelope"
        ) {
          card.navigate(nativePath)
        }
      }
    } else {
      WebDoorwayCard(card: card, title: L("Mail"), symbol: "envelope")
    }
  }
}

/// A part of the conversation the iPhone does not draw yet. It names what is there and hands the
/// message to the web presenter, which owns the live data.
private struct WebDoorwayCard: View {
  let card: ChatCardContext
  let title: String
  let symbol: String

  var body: some View {
    ChatCardShell {
      if let open = card.openInWeb {
        ChatCardDoorway(title: title, detail: L("Open in web"), symbol: symbol, action: open)
      } else {
        Label(title, systemImage: symbol).font(.subheadline.weight(.semibold))
      }
    }
  }
}

/// A page of web results, the way a search engine draws them. Paging runs another search, so the
/// iPhone shows the page the agent fetched.
private struct SearchResultsCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext

  var body: some View {
    let search = card.metadata["webSearch"]
    let page = search["page"].count
    ChatCardShell {
      ChatCardHeader(
        eyebrow: L("Web search"), title: search["query"].text,
        pill: page > 1 ? String(format: L("Page %lld"), Int64(page)) : nil)
      answer(search)
      ForEach(Array(search["results"].items.enumerated()), id: \.offset) { _, result in
        resultRow(result)
      }
      let related = search["related"].items.map(\.text).filter { !$0.isEmpty }
      if !related.isEmpty {
        Text(L("Related searches")).font(.caption.weight(.semibold)).foregroundStyle(palette.textMuted)
        ForEach(related, id: \.self) { query in
          Label(query, systemImage: "magnifyingglass").font(.caption).foregroundStyle(palette.text)
        }
      }
      Text(search["provider"].text).font(.caption2).foregroundStyle(palette.textMuted)
    }
  }

  @ViewBuilder private func answer(_ search: ChatValue) -> some View {
    let panel = search["knowledgePanel"]
    let text = search["answer"].text.isEmpty ? panel["description"].text : search["answer"].text
    if !text.isEmpty {
      let source = search["answerSource"].isObject ? search["answerSource"] : panel
      VStack(alignment: .leading, spacing: 4) {
        if !panel["title"].text.isEmpty {
          Text(panel["title"].text).font(.caption.weight(.semibold)).foregroundStyle(palette.text)
        }
        Text(text).font(.subheadline).foregroundStyle(palette.text)
        if let url = chatCardWebURL(source["url"].text) {
          Link(source["title"].text.isEmpty ? url.absoluteString : source["title"].text, destination: url)
            .font(.caption).foregroundStyle(palette.link)
        }
      }.padding(8).frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
    }
  }

  private func resultRow(_ result: ChatValue) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      if !result["source"].text.isEmpty {
        Text(result["source"].text).font(.caption2).foregroundStyle(palette.textMuted).lineLimit(1)
      }
      if let url = chatCardWebURL(result["url"].text) {
        Link(result["title"].text, destination: url).font(.subheadline.weight(.medium))
          .foregroundStyle(palette.link).multilineTextAlignment(.leading)
      } else {
        Text(result["title"].text).font(.subheadline.weight(.medium)).foregroundStyle(palette.text)
      }
      if !result["snippet"].text.isEmpty {
        let date = result["date"].text.isEmpty ? "" : result["date"].text + " — "
        Text(date + result["snippet"].text).font(.caption).foregroundStyle(palette.textMuted)
      }
    }.frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
  }
}

/// Started-work acknowledgement rendered natively from `/api/v1/tasks?ids=` and `/api/v1/tasks/:id/work`.
private struct TicketWorkStartedCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  @State private var task: ChatValue?
  @State private var record: ChatValue?
  @State private var loaded = false
  @State private var failed = false
  @State private var attempt = 0

  private var started: ChatValue { card.metadata["ticketWorkStarted"] }
  private var taskID: String { started["taskId"].text }
  private var workID: String { started["workId"].text }

  private func statusLabel(_ status: String) -> String {
    switch status {
    case "queued": return L("Queued")
    case "active": return L("Working")
    case "parked": return L("Paused")
    case "waiting_machine": return L("Blocked")
    case "done": return L("Completed")
    case "cancelled": return L("Cancelled")
    case "failed": return L("Failed")
    default: return status
    }
  }

  @MainActor private func load() async {
    guard !taskID.isEmpty, !workID.isEmpty else {
      loaded = true
      return
    }
    failed = false
    do {
      async let listed = card.api.get("/api/v1/tasks?ids=" + taskID)
      async let work = card.api.get("/api/v1/tasks/" + taskID + "/work")
      let (tasksResult, workResult) = try await (listed, work)
      try Task.checkCancellation()
      task = tasksResult.items.first { $0.id == taskID }
      record = workResult["records"].items.first { $0.id == workID }
      loaded = true
    } catch where !Task.isCancelled {
      failed = true
      loaded = true
    } catch {}
  }

  var body: some View {
    ChatCardShell {
      ChatCardHeader(title: L("Started work"))
      if !loaded {
        ProgressView().frame(maxWidth: .infinity)
      } else if failed {
        Text(L("Could not load this card.")).font(.caption).foregroundStyle(palette.textMuted)
        ChatCardLink(title: L("Try again")) { attempt += 1 }
      } else if let task {
        let title = [task["title"].text, task["purpose"].text].first { !$0.isEmpty } ?? L("Untitled")
        let projectID = task["projectId"].text
        ChatCardDoorway(title: title) {
          if !projectID.isEmpty, UUID(uuidString: projectID) != nil {
            card.navigate("/projects/" + projectID + "/board?task=" + task.id)
          } else {
            card.openInWeb?()
          }
        }
      } else {
        Text(L("This ticket isn’t available to you.")).font(.caption).foregroundStyle(palette.textMuted)
      }
      if let record {
        let status = record["status"].text
        let channelID = record["thread"]["channelId"].text
        let threadID = record["thread"]["id"].text
        if !status.isEmpty {
          HStack(spacing: 6) {
            Circle().fill(status == "failed" ? palette.danger : status == "active" ? palette.contentAccent : palette.textMuted)
              .frame(width: 8, height: 8)
            Text(statusLabel(status)).font(.caption).foregroundStyle(palette.textMuted)
          }
        }
        if !channelID.isEmpty, !threadID.isEmpty {
          ChatCardLink(title: L("Open the work thread")) {
            card.navigate("/channels/" + channelID + "/threads/" + threadID)
          }
        }
      }
    }
    .task(id: taskID + "/" + workID + "#" + String(attempt)) { await load() }
  }
}

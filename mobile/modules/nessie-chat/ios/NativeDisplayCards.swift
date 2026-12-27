import NessieUI
import SwiftUI

/// What a card knows about the message it is drawn for. Every card reads its own contribution from
/// the message and the viewer's own endpoints; nothing here is copied from another message.
struct ChatCardContext {
  let api: ChatAPI
  let channel: ChatValue
  let message: ChatValue
  let navigate: (String) -> Void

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
    case "DashboardWidgets": DashboardWidgetsCard(card: card)
    case "Mail":
      if NativeEmailCard.shows(card.metadata["mailSurfaceDoorway"]) {
        NativeEmailCard(card: card)
      } else {
        MailDoorwayCard(card: card)
      }
    case "Dashboard": DashboardCard(card: card)
    case "Tickets": TicketsCard(card: card)
    case "RecordList": RecordListCard(card: card)
    case "Specialists": SpecialistsCard(card: card)
    case "SearchResults": SearchResultsCard(card: card)
    case "Progress": ProgressCard(card: card)
    case "Handoff": HandoffCard(card: card)
    case "Conversation": ConversationCard(card: card)
    case "Outbox": OutboxCard(card: card)
    case "Table": TableChatCard(card: card)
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
      if card.metadata["voiceCall"]["endedFor"].text == "credits_exhausted" {
        Text(L("The call ended because the credits ran out.")).font(.caption).foregroundStyle(palette.textMuted)
      }
      if !card.twin.isEmpty { ChatMarkdown(text: card.twin) }
      let transcript = card.metadata["voiceCall"]["transcriptAttachmentId"].text
      if UUID(uuidString: transcript) != nil {
        VoiceTranscriptDoorway(
          api: card.api, attachmentID: transcript, partial: card.metadata["voiceCall"]["partial"].yes)
      }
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
    let draft = doorway["draftId"].text
    if let nativePath = MailDoorwayPath.url(from: doorway), doorway["source"].text == "gmail",
      doorway["mode"].text == "compose", !draft.isEmpty {
      MailDraftChatCard(
        card: card, accountID: doorway["accountId"].text, draftID: draft, editPath: nativePath)
    } else if let nativePath = MailDoorwayPath.url(from: doorway) {
      ChatCardShell {
        ChatCardDoorway(
          title: L("Mail"),
          detail: L(doorway["mode"].text == "compose" ? "Open draft" : "Open in Mail"),
          symbol: "envelope"
        ) {
          card.navigate(nativePath)
        }
      }
    }
  }
}

/// Started-work acknowledgement rendered natively from `/api/v1/tasks?ids=` and `/api/v1/tasks/:id/work`.
private struct TicketWorkStartedCard: View {
  @Environment(\.nessieStrings) private var strings
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  @State private var task: ChatValue?
  @State private var record: ChatValue?
  @State private var loaded = false
  @State private var failed = false
  @State private var attempt = 0

  @State private var expanded = false
  private var started: ChatValue { card.metadata["ticketWorkStarted"] }
  private var taskID: String { started["taskId"].text }
  private var workID: String { started["workId"].text }

  /// Refresh while work is live or the card tracks the ticket alone.
  private var polling: Bool {
    guard let record else { return task != nil && workID.isEmpty }
    return TicketWorkWords.isLive(record["status"].text)
  }

  @MainActor private func load() async {
    guard !taskID.isEmpty else {
      loaded = true
      return
    }
    failed = false
    do {
      async let listed = card.api.get("/api/v1/tasks?ids=" + taskID, forceNetwork: true)
      async let work: ChatValue = workID.isEmpty ? .null : card.api.get("/api/v1/tasks/" + taskID + "/work", forceNetwork: true)
      let (tasksResult, workResult) = try await (listed, work)
      try Task.checkCancellation()
      task = tasksResult.items.first { $0.id == taskID }
      record = workResult["records"].items.first { $0.id == workID }
      loaded = true
    } catch where !Task.isCancelled {
      // A failed repeat read keeps what the card already shows.
      guard task == nil else { return }
      failed = true
      loaded = true
    } catch {}
  }

  var body: some View {
    ChatCardShell {
      ChatCardHeader(title: L("Ticket"))
      if !loaded {
        ProgressView().frame(maxWidth: .infinity)
      } else if failed {
        Text(L("Could not load this card.")).font(.caption).foregroundStyle(palette.textMuted)
        ChatCardLink(title: L("Try again")) {
          loaded = false
          attempt += 1
        }
      } else if let task {
        let name = [task["title"].text, task["purpose"].text].first { !$0.isEmpty } ?? L("Untitled")
        let title = [task["key"].text, name].filter { !$0.isEmpty }.joined(separator: " · ")
        Text(projectsStatusLabel(task["status"].text)).nessieText(.footnote, .inkMuted)
        let projectID = task["projectId"].text
        if UUID(uuidString: projectID) != nil {
          ChatCardDoorway(title: title) { card.navigate("/projects/" + projectID + "/board?task=" + task.id) }
        } else {
          Text(title).font(.subheadline.weight(.semibold))
        }
      } else {
        Text(L("This ticket isn’t available to you.")).font(.caption).foregroundStyle(palette.textMuted)
      }
      if let record, task != nil {
        let status = record["status"].text
        let channelID = record["thread"]["channelId"].text
        let threadID = record["thread"]["id"].text
        if !status.isEmpty {
          HStack(spacing: 6) {
            let tint = status == "active" ? palette.contentAccent : palette.textMuted
            Circle().fill(status == "failed" ? palette.danger : tint)
              .frame(width: 8, height: 8)
            Text(ticketsText("ticketWorkStarted.status", ["status": TicketWorkWords.status(status)]))
              .font(.caption).foregroundStyle(palette.textMuted)
          }
        }
        if !channelID.isEmpty, !threadID.isEmpty {
          ChatCardLink(title: L("Open the work thread")) {
            card.navigate("/channels/" + channelID + "/threads/" + threadID)
          }
        }
      }
      if let task {
        NessieLink(ticketsText("common.activity.title"), icon: expanded ? .chevronDown : .chevronRight) {
          expanded.toggle()
        }
        .accessibilityHint(expanded ? strings.hide : strings.show)
        if expanded {
          CardTicketHistory(api: card.api, projectID: task["projectId"].text, taskID: taskID).id(taskID)
        }
      }
    }
    .task(id: taskID + "/" + workID + "#" + String(attempt)) {
      await load()
      while !Task.isCancelled, polling {
        do { try await Task.sleep(for: .seconds(10)) } catch { return }
        await load()
      }
    }
  }
}

private struct CardTicketHistory: View {
  @StateObject private var store: TicketStore

  init(api: ChatAPI, projectID: String, taskID: String) {
    _store = StateObject(wrappedValue: TicketStore(api: api, projectID: projectID, board: nil,
      taskID: taskID, canWrite: false))
  }

  var body: some View {
    TicketActivitySection(store: store).task {
      store.chatTimeline = true
      async let names: Void = store.readActivityNames()
      await store.readActivityLog()
      await names
      while !Task.isCancelled {
        do { try await Task.sleep(for: .seconds(10)) } catch { return }
        // Leave older pages in place while someone is reading them.
        if store.activity.count <= 20 { await store.readActivityLog() }
      }
    }
  }
}

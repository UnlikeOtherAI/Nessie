import CryptoKit
import OSLog
import SwiftUI

private let ticketCardLog = Logger(subsystem: "com.unlikeotherai.nessie", category: "cards")

/// What can be decided about a listed ticket without leaving the chat: its priority, and asking why.
struct TicketTriageRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  let task: ChatValue
  let refresh: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      if task["viewerCanSetPriority"].yes {
        TicketPriorityControl(card: card, task: task, refresh: refresh)
      }
      TicketReferenceButton(card: card, action: "explain", tasks: [task], refresh: refresh)
    }
  }
}

/// A new priority is saved against the ticket as it was read; a ticket changed since is shown first.
private struct TicketPriorityControl: View {
  private struct Draft {
    let priority: String
    let revision: String
    let previous: String
  }

  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  let task: ChatValue
  let refresh: () -> Void
  @State private var draft: Draft?
  @State private var saving = false
  @State private var failed = false

  private var current: String { task["priority"].text }
  private var changed: Bool {
    guard let draft else { return false }
    return task["updatedAt"].text != draft.revision || current != draft.previous
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Picker(
        ticketsText("ticketTriage.priorityFor", ["title": ticketTitle(task)]),
        selection: Binding(get: { draft?.priority ?? current }, set: choose)
      ) {
        ForEach(["low", "medium", "high", "urgent"], id: \.self) { priority in
          Text(ticketPriorityLabel(priority)).tag(priority)
        }
      }.pickerStyle(.menu).disabled(saving)
      if let draft {
        if changed {
          note(ticketsText("ticketTriage.changed", [
            "current": ticketPriorityLabel(current), "intended": ticketPriorityLabel(draft.priority)
          ]))
        }
        if failed { note(ticketsText("ticketTriage.saveFailed")) }
        HStack {
          ChatCardLink(title: changed ? ticketsText("ticketTriage.applyLatest") : projectsText("common.save")) {
            Task { await save(draft.priority) }
          }
          ChatCardLink(title: projectsText("common.cancel")) {
            self.draft = nil
            failed = false
          }
        }.disabled(saving)
      }
    }
  }

  private func note(_ text: String) -> some View {
    Text(text).font(.caption).foregroundStyle(palette.textMuted)
  }

  private func choose(_ priority: String) {
    failed = false
    draft = priority == current
      ? nil : Draft(priority: priority, revision: task["updatedAt"].text, previous: current)
  }

  @MainActor private func save(_ priority: String) async {
    guard !saving else { return }
    saving = true
    failed = false
    defer { saving = false }
    do {
      _ = try await card.api.get("/api/v1/tasks/" + ClientsLink.segment(task.id) + "/priority", "POST", [
        "priority": priority, "expectedRevision": task["updatedAt"].text, "expectedPriority": current
      ])
      draft = nil
      refresh()
    } catch let refused as ChatFailure where refused.code == "TASK_REVISION_CHANGED" {
      // The ticket is read again, and the choice is offered against what it says now.
      refresh()
    } catch {
      ticketCardLog.notice("A priority was not saved: \(error.localizedDescription, privacy: .public)")
      failed = true
    }
  }
}

/// Posts a question or a shortlist about listed tickets under the card's message. Only the press writes.
struct TicketReferenceButton: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  /// `explain`, `compare` or `send`.
  let action: String
  let tasks: [ChatValue]
  let refresh: () -> Void
  @State private var sending = false
  @State private var sent: String?
  @State private var failed = false

  private var ids: [String] { tasks.map(\.id).sorted() }
  /// A changed ticket may be asked about again; the same shortlist is the same decision.
  private var selection: String {
    let parts = action == "send" ? ids : tasks.map { $0.id + "@" + $0["updatedAt"].text }.sorted()
    return action + ":" + parts.joined(separator: ",")
  }

  var body: some View {
    if !card.message["threadId"].text.isEmpty, !tasks.isEmpty {
      VStack(alignment: .leading, spacing: 2) {
        ChatCardLink(
          title: sent == selection ? ticketsText("ticketTriage.sent") : ticketsText("ticketTriage.action." + action)
        ) { Task { await send() } }
          .disabled(sending || sent == selection)
        if failed {
          Text(ticketsText("ticketTriage.sendFailed")).font(.caption).foregroundStyle(palette.textMuted)
        }
      }
    }
  }

  @MainActor private func send() async {
    guard !sending else { return }
    let chosen = selection
    sending = true
    failed = false
    defer { sending = false }
    let thread = card.message["threadId"].text
    let root = card.message["rootMessageId"].text.isEmpty ? card.message.id : card.message["rootMessageId"].text
    let seed = [card.api.owner, thread, card.message.id, chosen].joined(separator: "\n")
    let key = SHA256.hash(data: Data(seed.utf8)).map { String(format: "%02x", $0) }.joined()
    var content = ticketsText("ticketTriage.message." + action, ["ids": ids.joined(separator: ", ")])
    // A long list is summarised; the tickets themselves travel in the reference.
    if content.count > 4000 {
      content = ticketsText("ticketTriage.action." + action) + " · "
        + ticketsText("ticketTriage.selected", ["count": String(ids.count)])
    }
    do {
      _ = try await card.api.get("/api/v1/messaging/threads/" + ClientsLink.segment(thread) + "/messages", "POST", [
        "clientMessageId": "ticket:" + key, "rootMessageId": root, "content": content,
        "ticketReference": ["action": action, "messageId": card.message.id, "taskIds": ids]
      ])
      sent = chosen
    } catch {
      ticketCardLog.notice("Tickets were not sent: \(error.localizedDescription, privacy: .public)")
      if let refused = error as? ChatFailure,
        ["TICKET_REFERENCE_UNAVAILABLE", "TICKET_WORK_THREAD_READ_ONLY"].contains(refused.code) {
        refresh()
      }
      failed = true
    }
  }
}

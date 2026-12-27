import NessieUI
import SwiftUI

/// What a change names, in words: the web's `activity-presentation.ts` on the ticket. A thing with no
/// name now reads as untitled, never as blank.
@MainActor enum TicketActivityWords {
  static func ref(_ ref: ChatValue, _ store: TicketStore) -> String {
    switch ref["kind"].text {
    case "column", "epic", "file", "label", "type":
      let name = ref["name"].text
      return name.isEmpty ? ticketsText("common.activity.untitled") : name
    case "user": return who("user", ref["userId"].text, store)
    case "agent": return who("agent", ref["agentId"].text, store)
    case "delegated": return TicketWorkWords.delegatedName(ref["owner"])
    case "status": return projectsStatusLabel(ref["value"].text)
    case "priority": return projectsPriorityLabel(ref["value"].text)
    case "date":
      guard let day = TicketDay.label(ref["value"].text + "T00:00:00Z") else { return ref["value"].text }
      return day
    default: return ticketsText("common.activity.untitled")
    }
  }

  /// A person or an agent a change names; "Someone" when no directory names them.
  static func who(_ kind: String, _ id: String, _ store: TicketStore) -> String {
    guard kind == "user" || kind == "agent" else { return ticketsText("common.activity.someone") }
    return store.named(id) ?? ticketsText("common.activity.someone")
  }

  private static func list(_ refs: [ChatValue], _ store: TicketStore) -> String {
    refs.map { ref($0, store) }.joined(separator: ", ")
  }

  /// What happened, as the words after the author's name: "moved it from To do to In progress". Each
  /// side is named only when the change has it.
  static func change(_ entry: ChatValue, _ store: TicketStore) -> String {
    let from = entry["from"] == .null ? nil : ref(entry["from"], store)
    let to = entry["to"] == .null ? nil : ref(entry["to"], store)
    func fromTo(_ noun: String) -> String {
      switch (from, to) {
      case (.some(let from), .some(let to)):
        return ticketsText("common.activity.change.\(noun).fromTo", ["from": from, "to": to])
      case (_, .some(let to)): return ticketsText("common.activity.change.\(noun).to", ["to": to])
      case (.some(let from), nil): return ticketsText("common.activity.change.\(noun).from", ["from": from])
      default: return ticketsText("common.activity.change.\(noun).none")
      }
    }
    let kind = entry["kind"].text
    switch kind {
    case "created":
      return ticketsText("common.activity.change.created", ["thing": ticketsText("common.activity.thing.ticket")])
    case "moved": return fromTo("moved")
    case "status_changed": return fromTo("status")
    case "priority_changed": return fromTo("priority")
    case "type_changed": return fromTo("type")
    case "epic_changed": return fromTo("epic")
    case "schedule_changed": return fromTo("schedule")
    case "assigned":
      return to.map { ticketsText("common.activity.change.assigned.to", ["to": $0]) }
        ?? ticketsText("common.activity.change.assigned.none")
    case "unassigned":
      return from.map { ticketsText("common.activity.change.unassigned.from", ["from": $0]) }
        ?? ticketsText("common.activity.change.assigned.none")
    case "labels_changed":
      // Two independent clauses, so no language needs a plural to agree with a count.
      let added = entry["added"].items, removed = entry["removed"].items
      let said = [
        added.isEmpty ? nil : ticketsText("common.activity.change.labels.added", ["added": list(added, store)]),
        removed.isEmpty ? nil : ticketsText("common.activity.change.labels.removed", ["removed": list(removed, store)]),
      ].compactMap { $0 }
      return said.isEmpty ? ticketsText("common.activity.change.labels.none") : said.joined(separator: " ")
    case "file_added":
      let added = entry["added"].items
      return added.isEmpty ? ticketsText("common.activity.change.file.addedNone")
        : ticketsText("common.activity.change.file.added", ["files": list(added, store)])
    case "file_removed":
      let removed = entry["removed"].items
      return removed.isEmpty ? ticketsText("common.activity.change.file.removedNone")
        : ticketsText("common.activity.change.file.removed", ["files": list(removed, store)])
    default: return ticketsText("common.activity.change." + kind)
    }
  }

  /// Who made a change. Nobody's picture for a connected board's sync or the platform: the name says which.
  static func author(_ actor: ChatValue, _ store: TicketStore) -> String {
    switch actor["kind"].text {
    case "user": return who("user", actor["userId"].text, store)
    case "agent":
      return actor["name"].text.isEmpty ? who("agent", actor["agentId"].text, store) : actor["name"].text
    case "delegated": return TicketWorkWords.delegatedName(actor["owner"])
    case "source": return ticketsText("common.activity.source")
    case "system": return ticketsText("common.activity.system")
    default: return ticketsText("common.activity.someone")
    }
  }
}

/// What changed on a ticket and who changed it, newest first (docs/standards/history-reads.md), 20 at
/// a time. The end of the list is part of the answer: it says when older changes are withheld.
struct TicketActivitySection: View {
  @ObservedObject var store: TicketStore
  @State private var paging: NessiePagingState = .finished

  private var entries: [ChatValue] { store.activity }
  private var last: String {
    switch store.activityEnd {
    case "unavailable": return ticketsText("common.activity.stopped")
    case "history": return ticketsText("common.activity.end.ticket")
    default: return ""
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s0) {
      if entries.isEmpty, store.readFailed("activity") {
        NessieErrorState(ticketsText("common.activity.loadError"), layout: .inline) {
          Task { await store.readActivityLog() }
        }
          .padding(.horizontal, NessieSpace.s16)
      } else if entries.isEmpty, store.activityUnread {
        NessieSpinner().padding(NessieSpace.s16)
      } else if entries.isEmpty, last.isEmpty {
        Text(projectsText("common.activity.untitled")).nessieText(.body, .inkMuted).padding(NessieSpace.s16)
      }
      ForEach(Array(entries.enumerated()), id: \.element.id) { index, entry in
        row(entry, isLast: index == entries.count - 1 && store.activityNext == nil)
      }
      if store.activityNext != nil {
        NessieLoadMore(paging, title: ticketsText("common.activity.showMore")) { Task { await more() } }
          .padding(.horizontal, NessieSpace.s16)
      }
      if !last.isEmpty, !entries.isEmpty {
        Text(last).nessieText(.footnote, .inkSubtle).fixedSize(horizontal: false, vertical: true)
          .padding(.horizontal, NessieSpace.s32).padding(.vertical, NessieSpace.s8)
          .accessibilityIdentifier("nessie.native.ticket.activity.end")
      }
    }
    .padding(.horizontal, NessieSpace.s16)
  }

  private func row(_ entry: ChatValue, isLast: Bool) -> some View {
    let work = entry["work"]
    let title = work == .null
      ? TicketActivityWords.author(entry["actor"], store) + " " + TicketActivityWords.change(entry, store)
      : TicketWorkWords.historyLine(work)
    return NessieTimelineItem(title, meta: work == .null ? DevTime.dateTime(entry["at"].text) : nil, isLast: isLast) {
      if !entry["comment"].text.isEmpty {
        Text(entry["comment"].text).nessieText(.body, .ink).fixedSize(horizontal: false, vertical: true)
      }
    }
    .accessibilityIdentifier("nessie.native.ticket.activity." + entry["kind"].text)
  }

  private func more() async {
    paging = .loading
    let before = entries.count
    await store.readActivityLog(older: true)
    paging = store.activityNext == nil || entries.count == before ? .finished : .more
  }
}

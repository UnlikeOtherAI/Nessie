import NessieUI
import SwiftUI

func ticketStatusLabel(_ value: String) -> String {
  switch value {
  case "inbox": return L("Inbox")
  case "assigned": return L("Assigned")
  case "in_progress": return L("In progress")
  case "review": return L("Review")
  case "done": return L("Done")
  case "failed": return L("Failed")
  case "cancelled": return L("Cancelled")
  case "awaiting_approval": return L("Awaiting approval")
  default: return value
  }
}

func ticketPriorityLabel(_ value: String) -> String {
  switch value {
  case "low": return L("Low")
  case "medium": return L("Medium")
  case "high": return L("High")
  case "urgent": return L("Urgent")
  default: return value
  }
}

func ticketTitle(_ task: ChatValue) -> String {
  [task["title"].text, task["purpose"].text].first { !$0.isEmpty } ?? ""
}

/// One listed ticket. It opens on its project's board; a ticket with no project has no page to open.
struct TicketLine: View {
  let card: ChatCardContext
  let task: ChatValue

  var body: some View {
    let name = ticketTitle(task)
    let title = name.isEmpty ? L("Untitled") : name
    let project = task["projectId"].text
    let detail = ticketStatusLabel(task["status"].text) + " · " + ticketPriorityLabel(task["priority"].text)
    if UUID(uuidString: task.id) != nil {
      ChatCardDoorway(title: title, detail: detail) {
        // A ticket without a project opens with the team's follow-up tasks.
        card.navigate(
          UUID(uuidString: project) != nil
            ? "/projects/" + project + "/board?task=" + task.id : "/comms/tasks/" + task.id)
      }
    } else {
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.subheadline.weight(.semibold))
        Text(detail).font(.caption)
      }
    }
  }
}

/// Every listed ticket side by side: filtered by title, sorted, and narrowed to the ones this person
/// shortlisted. The shortlist stays on this device.
struct TicketCompareCard: View {
  private static let pageSize = 10
  private static let ranks = ["urgent": 0, "high": 1, "medium": 2, "low": 3]

  private enum Order: String, CaseIterable { case original, priority, title }

  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  let ids: [String]
  let storageKey: String
  /// Moved when the server says a ticket changed.
  let live: Int
  @State private var tasks: [ChatValue]?
  @State private var failed = false
  @State private var attempt = 0
  @State private var filter = ""
  @State private var order = Order.original
  @State private var onlyShortlist = false
  @State private var page = 0
  @State private var chosen: [String]?

  private var shortlist: [String] {
    chosen ?? (UserDefaults.standard.stringArray(forKey: storageKey) ?? []).filter(ids.contains)
  }

  private func visible(_ all: [ChatValue]) -> [ChatValue] {
    let text = filter.trimmingCharacters(in: .whitespacesAndNewlines)
    let rows = all.filter { task in
      (!onlyShortlist || shortlist.contains(task.id))
        && (text.isEmpty || ticketTitle(task).localizedCaseInsensitiveContains(text))
    }
    switch order {
    case .original: return rows
    case .priority:
      return rows.sorted { Self.ranks[$0["priority"].text, default: 4] < Self.ranks[$1["priority"].text, default: 4] }
    case .title:
      return rows.sorted { ticketTitle($0).localizedStandardCompare(ticketTitle($1)) == .orderedAscending }
    }
  }

  var body: some View {
    ChatCardShell {
      ChatCardHeader(title: L("Tickets"), pill: String(ids.count))
      controls
      if let tasks {
        results(tasks)
      } else if failed {
        Text(L("Could not load this card.")).font(.caption).foregroundStyle(palette.textMuted)
        ChatCardLink(title: L("Try again")) { attempt += 1 }
      } else {
        ProgressView().frame(maxWidth: .infinity)
      }
    }.task(id: ids.joined(separator: ",") + "#" + String(attempt) + "#" + String(live)) { await load() }
  }

  @ViewBuilder private var controls: some View {
    NessieSearchField(text: $filter, placeholder: L("Filter by title"))
      .onChange(of: filter) { _, _ in page = 0 }
    Picker(L("Sort tickets"), selection: $order) {
      Text(L("Original order")).tag(Order.original)
      Text(L("Priority")).tag(Order.priority)
      Text(L("Title")).tag(Order.title)
    }.onChange(of: order) { _, _ in page = 0 }
    Toggle(L("Shortlist only"), isOn: $onlyShortlist).font(.subheadline)
      .onChange(of: onlyShortlist) { _, _ in page = 0 }
  }

  @ViewBuilder private func results(_ all: [ChatValue]) -> some View {
    let rows = visible(all)
    let pages = max(1, (rows.count + Self.pageSize - 1) / Self.pageSize)
    let current = min(page, pages - 1)
    if rows.isEmpty { Text(L("No tickets match.")).font(.subheadline).foregroundStyle(palette.textMuted) }
    ForEach(Array(rows.dropFirst(current * Self.pageSize).prefix(Self.pageSize)), id: \.id) { task in
      HStack(alignment: .top, spacing: 4) {
        let marked = shortlist.contains(task.id)
        Button { toggle(task.id) } label: {
          Image(systemName: marked ? "checkmark.square.fill" : "square").frame(width: 44, height: 44)
        }.buttonStyle(.plain)
          .accessibilityLabel(String(format: L("Shortlist %@"), ticketTitle(task)))
          .accessibilityAddTraits(marked ? .isSelected : [])
        VStack(alignment: .leading, spacing: 4) {
          TicketLine(card: card, task: task)
          TicketTriageRow(card: card, task: task) { attempt += 1 }
        }
      }
    }
    if !shortlist.isEmpty {
      Text(String(format: L("Selected: %lld"), Int64(shortlist.count))).font(.caption)
        .foregroundStyle(palette.textMuted)
      let picked = all.filter { shortlist.contains($0.id) }
      TicketReferenceButton(card: card, action: "send", tasks: picked) { attempt += 1 }
      if picked.count > 1 {
        TicketReferenceButton(card: card, action: "compare", tasks: picked) { attempt += 1 }
      }
    }
    if all.count < ids.count {
      Text(L("Some tickets here are not shown because you do not have access to them."))
        .font(.caption).foregroundStyle(palette.textMuted)
    }
    if pages > 1 {
      HStack {
        Button { page = current - 1 } label: { Image(systemName: "chevron.backward") }
          .disabled(current == 0).accessibilityLabel(L("Previous"))
        Spacer()
        Text(String(format: L("Page %1$lld of %2$lld"), Int64(current + 1), Int64(pages))).font(.caption)
          .foregroundStyle(palette.textMuted)
        Spacer()
        Button { page = current + 1 } label: { Image(systemName: "chevron.forward") }
          .disabled(current >= pages - 1).accessibilityLabel(L("Next"))
      }.foregroundStyle(palette.link).frame(minHeight: 44)
    }
  }

  private func toggle(_ id: String) {
    var next = shortlist
    if let index = next.firstIndex(of: id) { next.remove(at: index) } else { next.append(id) }
    chosen = next
    UserDefaults.standard.set(next, forKey: storageKey)
  }

  /// The server reads fifty tickets at a time.
  @MainActor private func load() async {
    failed = false
    do {
      var read: [ChatValue] = []
      for start in stride(from: 0, to: ids.count, by: 50) {
        let batch = ids[start..<min(ids.count, start + 50)].joined(separator: ",")
        read += try await card.api.get("/api/v1/tasks?ids=" + batch, forceNetwork: true).items
      }
      let byID = Dictionary(read.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
      tasks = ids.compactMap { byID[$0] }
    } catch where !Task.isCancelled { failed = true } catch {}
  }
}

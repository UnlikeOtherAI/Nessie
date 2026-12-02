import SwiftUI

// MARK: - Lists

private let ticketPageSize = 10

/// The tickets an agent listed, read back as they are now. A ticket this viewer may not see has no row.
struct TicketsCard: View {
  let card: ChatCardContext
  @State private var page = 0

  var body: some View {
    let ids = card.metadata["taskListPresentation"]["taskIds"].items.map(\.text)
    let pages = max(1, (ids.count + ticketPageSize - 1) / ticketPageSize)
    let current = min(page, pages - 1)
    let slice = Array(ids[(current * ticketPageSize)..<min(ids.count, (current + 1) * ticketPageSize)])
    ChatCardResource(
      api: card.api, path: "/api/tasks?ids=" + slice.joined(separator: ","), twin: card.twin
    ) { tasks in
      TicketRows(card: card, ids: slice, tasks: tasks.items, page: current, pages: pages) { page = $0 }
    }.id(current)
  }
}

private struct TicketRows: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  let ids: [String]
  let tasks: [ChatValue]
  let page: Int
  let pages: Int
  let move: (Int) -> Void

  private func status(_ value: String) -> String {
    switch value {
    case "inbox": L("Inbox")
    case "assigned": L("Assigned")
    case "in_progress": L("In progress")
    case "review": L("Review")
    case "done": L("Done")
    case "failed": L("Failed")
    case "cancelled": L("Cancelled")
    case "awaiting_approval": L("Awaiting approval")
    default: value
    }
  }

  private func priority(_ value: String) -> String {
    switch value {
    case "low": L("Low")
    case "medium": L("Medium")
    case "high": L("High")
    case "urgent": L("Urgent")
    default: value
    }
  }

  var body: some View {
    let byID = Dictionary(tasks.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let rows = ids.compactMap { byID[$0] }
    ChatCardShell {
      ChatCardHeader(title: L("Tickets"))
      ForEach(rows, id: \.id) { task in
        let title = [task["title"].text, task["purpose"].text].first { !$0.isEmpty } ?? L("Untitled")
        ChatCardDoorway(
          title: title, detail: status(task["status"].text) + " · " + priority(task["priority"].text),
          action: { card.openInWeb?() }
        ).disabled(card.openInWeb == nil)
      }
      if rows.count < ids.count {
        Text(L("Some tickets here are not shown because you do not have access to them."))
          .font(.caption).foregroundStyle(palette.textMuted)
      }
      if pages > 1 {
        HStack {
          Button { move(page - 1) } label: { Image(systemName: "chevron.backward") }
            .disabled(page == 0).accessibilityLabel(L("Previous"))
          Spacer()
          Text(String(format: L("Page %1$lld of %2$lld"), Int64(page + 1), Int64(pages))).font(.caption)
            .foregroundStyle(palette.textMuted)
          Spacer()
          Button { move(page + 1) } label: { Image(systemName: "chevron.forward") }
            .disabled(page >= pages - 1).accessibilityLabel(L("Next"))
        }.foregroundStyle(palette.link).frame(minHeight: 44)
      }
    }
  }
}

/// Records an agent found — documents, emails or client records — five at a time, opened in place.
struct RecordListCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  @State private var page = 0
  @State private var selected: String?
  private static let pageSize = 5

  private var base: String { "/api/messages/" + card.message.id + "/reference-list" }

  private var heading: String {
    switch card.metadata["referenceList"]["kind"].text {
    case "documents": L("Documents")
    case "email": L("Emails")
    default: L("CRM records")
    }
  }

  var body: some View {
    ChatCardResource(api: card.api, path: base, twin: card.twin) { rows in
      let items = rows.items
      let pages = max(1, (items.count + Self.pageSize - 1) / Self.pageSize)
      let current = min(page, pages - 1)
      let shown = items.dropFirst(current * Self.pageSize).prefix(Self.pageSize)
      ChatCardShell {
        ChatCardHeader(title: heading, pill: items.isEmpty ? nil : String(items.count))
        if items.isEmpty { Text(L("No records to show.")).font(.caption).foregroundStyle(palette.textMuted) }
        ForEach(Array(shown), id: \.id) { row in
          VStack(alignment: .leading, spacing: 4) {
            ChatCardDoorway(title: row["title"].text.isEmpty ? L("Untitled") : row["title"].text) {
              selected = selected == row.id ? nil : row.id
            }
            if selected == row.id { detail(row) }
          }
        }
        if pages > 1 {
          HStack {
            Button { page = current - 1; selected = nil } label: { Image(systemName: "chevron.backward") }
              .disabled(current == 0).accessibilityLabel(L("Previous"))
            Spacer()
            Text(String(format: L("Page %1$lld of %2$lld"), Int64(current + 1), Int64(pages))).font(.caption)
              .foregroundStyle(palette.textMuted)
            Spacer()
            Button { page = current + 1; selected = nil } label: { Image(systemName: "chevron.forward") }
              .disabled(current >= pages - 1).accessibilityLabel(L("Next"))
          }.foregroundStyle(palette.link).frame(minHeight: 44)
        }
      }
    }
  }

  private func openPath(_ detail: ChatValue) -> String? {
    switch detail["kind"].text {
    case "documents":
      return detail["spaceId"].isUUID
        ? "/knowledge-base/spaces/" + detail["spaceId"].text + "?pageId=" + chatCardQuery(detail.id) : nil
    case "email":
      return detail["agentId"].isUUID
        ? "/admin/agents/" + detail["agentId"].text + "/mailbox?conversation="
          + chatCardQuery(detail["conversationId"].text) + "&message=" + chatCardQuery(detail.id)
        : nil
    default: return nil
    }
  }

  @ViewBuilder private func detail(_ row: ChatValue) -> some View {
    ChatCardResource(api: card.api, path: base + "?item=" + chatCardQuery(row.id)) { record in
      VStack(alignment: .leading, spacing: 6) {
        if record["kind"].text == "crm" {
          ForEach(Array(record["fields"].items.enumerated()), id: \.offset) { _, field in
            VStack(alignment: .leading, spacing: 1) {
              Text(field["label"].text).font(.caption.weight(.semibold)).foregroundStyle(palette.textMuted)
              Text(field["value"].scalarText).font(.subheadline).foregroundStyle(palette.text)
            }
          }
        } else {
          Text(record["text"].text).font(.subheadline).foregroundStyle(palette.text).textSelection(.enabled)
        }
        if let path = openPath(record) { ChatCardLink(title: L("Open")) { card.navigate(path) } }
      }.padding(8).frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
    }
  }
}

/// The specialists an agent can hand work to, with what each is for.
struct SpecialistsCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext

  var body: some View {
    let reference = card.metadata["specialistTeamRef"]
    ChatCardResource(
      api: card.api,
      path: "/api/agents/" + reference["rootAgentId"].text + "/specialists?revision="
        + chatCardQuery(reference["revision"].text),
      twin: card.twin
    ) { graph in
      let nodes = Dictionary(
        graph["nodes"].items.map { ($0["agentId"].text, $0) }, uniquingKeysWith: { first, _ in first })
      let edges = graph["edges"].items.filter { $0["enabled"] != .flag(false) }
      ChatCardShell {
        ChatCardHeader(
          eyebrow: L("Specialists"), title: nodes[graph["rootAgentId"].text]?["name"].text ?? L("Agent"))
        ForEach(edges, id: \.id) { edge in
          let specialist = nodes[edge["specialistAgentId"].text] ?? .null
          VStack(alignment: .leading, spacing: 2) {
            Text(specialist["name"].text).font(.subheadline.weight(.semibold)).foregroundStyle(palette.text)
            if !specialist["role"].text.isEmpty {
              Text(specialist["role"].text).font(.caption).foregroundStyle(palette.textMuted)
            }
            if !edge["purpose"].text.isEmpty {
              Text(edge["purpose"].text).font(.caption).foregroundStyle(palette.text)
            }
          }.frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
        }
      }
    }
  }
}

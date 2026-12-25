import SwiftUI

// MARK: - Lists

private let ticketPageSize = 10
/// What says a listed ticket may read differently now.
private let ticketListEvents: Set<String> = ["task.updated", "task.activity", "board.updated"]
/// What the web rechecks a reference list on. It asks on no timer: only an open row's detail does.
private let referenceListEvents: Set<String> = ["directory.updated", "agent.updated", "comms.contacts.updated"]

/// The tickets an agent listed, read back as they are now. A ticket this viewer may not see has no row.
struct TicketsCard: View {
  let card: ChatCardContext
  @State private var page = 0
  @State private var comparing: Bool?
  @State private var revision = 0
  @State private var live = 0

  private var shortlist: String { PersonStore.key("ticket-shortlist." + card.message.id, user: card.api.userID) }
  private var isComparing: Bool {
    comparing ?? !(UserDefaults.standard.stringArray(forKey: shortlist) ?? []).isEmpty
  }

  var body: some View {
    let ids = card.metadata["taskListPresentation"]["taskIds"].items.map(\.text)
    VStack(alignment: .leading, spacing: 6) {
      if isComparing {
        TicketCompareCard(card: card, ids: ids, storageKey: shortlist, live: live)
      } else {
        paged(ids)
      }
      if ids.count > 1 {
        ChatCardLink(title: L("Compare tickets")) { comparing = !isComparing }
          .accessibilityAddTraits(isComparing ? .isSelected : [])
      }
    }
    .modifier(ClientsInboxLive(
      api: card.api, key: card.message.id, interval: nil, events: ticketListEvents
    ) { live += 1 })
  }

  private func paged(_ ids: [String]) -> some View {
    let pages = max(1, (ids.count + ticketPageSize - 1) / ticketPageSize)
    let current = min(page, pages - 1)
    let slice = Array(ids[(current * ticketPageSize)..<min(ids.count, (current + 1) * ticketPageSize)])
    return ChatCardResource(
      api: card.api, path: "/api/v1/tasks?ids=" + slice.joined(separator: ","), twin: card.twin, revision: live
    ) { tasks in
      TicketRows(
        card: card, ids: slice, tasks: tasks.items, page: current, pages: pages, single: ids.count == 1,
        refresh: { revision += 1 }, move: { page = $0 })
    }.id("\(current)-\(revision)")
  }
}

private struct TicketRows: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  let ids: [String]
  let tasks: [ChatValue]
  let page: Int
  let pages: Int
  let single: Bool
  let refresh: () -> Void
  let move: (Int) -> Void

  var body: some View {
    let byID = Dictionary(tasks.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let rows = ids.compactMap { byID[$0] }
    ChatCardShell {
      ChatCardHeader(title: L("Tickets"))
      ForEach(rows, id: \.id) { task in
        TicketLine(card: card, task: task)
        if single { TicketTriageRow(card: card, task: task, refresh: refresh) }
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
  @State private var live = 0
  private static let pageSize = 5
  private static let recheck: (ChatValue) -> TimeInterval? = { _ in 30 }

  private var base: String { "/api/v1/messaging/messages/" + card.message.id + "/reference-list" }

  private var heading: String {
    switch card.metadata["referenceList"]["kind"].text {
    case "documents": return L("Documents")
    case "email": return L("Emails")
    default: return L("CRM records")
    }
  }

  var body: some View {
    // A folder, an agent or a contact can take a row away at any time, so the list asks again when told.
    ChatCardResource(api: card.api, path: base, twin: card.twin, revision: live) { rows in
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
    .modifier(ClientsInboxLive(
      api: card.api, key: card.message.id, interval: nil, events: referenceListEvents
    ) { live += 1 })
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
    case "crm": return crmPath(detail)
    default: return nil
    }
  }

  /// The record's own page, as the web names it: a mapped object keeps its object, people and companies theirs.
  private func crmPath(_ detail: ChatValue) -> String? {
    let scope = detail["scope"]
    let provider = scope["provider"].text
    let team = scope["teamId"].text
    guard !provider.isEmpty, !team.isEmpty, !detail.id.isEmpty else { return nil }
    let source = chatCardQuery(provider) + "/" + chatCardQuery(team)
    let kind = scope["kind"].text
    let object = scope["objectId"].text
    if kind == "objects" && !object.isEmpty {
      return "/comms/records/" + source + "/" + chatCardQuery(object) + "/" + chatCardQuery(detail.id)
    }
    return "/comms/" + (kind == "businesses" ? "businesses" : "customers") + "/" + source + "/"
      + chatCardQuery(detail.id)
  }

  @ViewBuilder private func detail(_ row: ChatValue) -> some View {
    // Folder grants change on an ancestor and a CRM can revoke without an event, so an open detail also asks.
    ChatCardResource(
      api: card.api, path: base + "?item=" + chatCardQuery(row.id), refresh: Self.recheck, revision: live
    ) { record in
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

/// The specialists an agent can hand work to, as its team was saved.
struct SpecialistsCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext

  var body: some View {
    let reference = card.metadata["specialistTeamRef"]
    ChatCardResource(
      api: card.api,
      path: "/api/v1/agents/" + reference["rootAgentId"].text + "/specialists?revision="
        + chatCardQuery(reference["revision"].text),
      twin: card.twin
    ) { graph in
      let root = graph["rootAgentId"].text
      let name = graph["nodes"].items.first { $0["agentId"].text == root }?["name"].text
      ChatCardShell {
        ChatCardHeader(eyebrow: L("Specialists"), title: name ?? L("Agent"))
        Text(String(format: L("Saved · revision %@"), String(graph["revision"].text.prefix(8))))
          .font(.caption).foregroundStyle(palette.textMuted)
        ChatCardLink(title: L("Open Sub-agents")) {
          card.navigate("/admin/agents/" + reference["rootAgentId"].text + "?tab=sub-agents")
        }
        NativeCardDiagram.team(graph, navigate: card.navigate)
        Text(NativeCardDiagram.legend(temporary: graph["edges"].items.contains { $0["temporary"].yes }))
          .font(.caption).foregroundStyle(palette.textMuted)
      }
    }
  }
}

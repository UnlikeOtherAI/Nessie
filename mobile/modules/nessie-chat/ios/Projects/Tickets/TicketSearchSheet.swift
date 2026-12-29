import NessieUI
import SwiftUI

/// Search the team's tickets, optionally restricted to a board or ticket role.
struct TicketSearchSheet<Leading: View>: View {
  let api: ChatAPI
  let selectingEpic: Bool
  let filter: String
  let exclude: Set<String>
  /// Drawn over the results, before anything is typed: the way out of a choice.
  private let leading: Leading?
  let pick: (ChatValue) -> Void

  init(api: ChatAPI, filter: String, exclude: Set<String>, pick: @escaping (ChatValue) -> Void)
    where Leading == EmptyView {
    self.init(api: api, filter: filter, exclude: exclude, selectingEpic: false, leading: { EmptyView() }, pick: pick)
  }

  init(
    api: ChatAPI, filter: String, exclude: Set<String>, selectingEpic: Bool, @ViewBuilder leading: () -> Leading,
    pick: @escaping (ChatValue) -> Void
  ) {
    self.api = api
    self.selectingEpic = selectingEpic
    self.filter = filter
    self.exclude = exclude
    self.leading = leading()
    self.pick = pick
  }

  @State private var text = ""

  private var searching: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSearchField(text: $text, placeholder: projectsText("ticketPicker.search"))
        .nessiePageMargin()
      if !searching, Leading.self != EmptyView.self, let leading {
        NessieSection { leading }
      }
      TicketSearchRows(api: api, filter: filter, text: text, exclude: exclude) { ticket in
        let closed = selectingEpic && TicketBoardModel.isArchived(ticket)
        let status = closed ? ticketsText("taskHierarchy.parentClosed") : projectsStatusLabel(ticket["status"].text)
        return NessieListRow(
          projectsTicketTitle(ticket),
          subtitle: projectsDetails(ticket["key"].text, status, projectsTypeName(ticket["type"])),
          leading: projectsTicketMark(ticket["type"]),
          action: closed ? nil : { pick(ticket) }
        )
      }
    }
  }
}

/// Epic and dependency pickers only offer rows from the current search, including while typing.
struct TicketSearchRows<Row: View>: View {
  let api: ChatAPI
  let filter: String
  let text: String
  let exclude: Set<String>
  var forceNetwork = false
  var includeColumn = false
  let row: (ChatValue) -> Row

  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var completed: Search?
  @State private var retries = 0

  private struct Search: Hashable {
    let filter: String
    let text: String
    let retries: Int
    let includeColumn: Bool
  }

  private var request: Search {
    Search(filter: filter, text: text, retries: retries, includeColumn: includeColumn)
  }

  var body: some View {
    let input = request
    let query = projectsTicketSearchText(input.text)
    if query == nil && (input.filter.isEmpty || !input.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
      NessieEmptyState(projectsText("ticketPicker.typeToSearch"), icon: .search)
    } else {
      NessieLoadState(completed == input ? phase : .loading, skeleton: .list, retry: { retries += 1 }) { found in
        let tickets = found.filter { !exclude.contains($0.id) }
        if tickets.isEmpty {
          NessieEmptyState(projectsText("taskDependencies.noMatches"), icon: .search)
        } else {
          NessieSection {
            ForEach(tickets, id: \.id) { row($0) }
          }
        }
      }
      .task(id: input) { await search(input, query: query) }
    }
  }

  private func search(_ input: Search, query: String?) async {
    var path = "/api/v1/tasks/search?limit=25"
    if input.includeColumn { path += "&includeColumn=true" }
    if !input.filter.isEmpty { path += "&" + input.filter }
    if let query { path += "&query=" + ClientsLink.segment(query) }
    do {
      if query != nil { try await Task.sleep(for: .milliseconds(250)) }
      let found = try await api.get(path, forceNetwork: forceNetwork).items
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(found)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("ticketPicker.error"))
    }
    completed = input
  }
}

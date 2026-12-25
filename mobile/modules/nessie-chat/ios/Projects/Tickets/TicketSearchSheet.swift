import NessieUI
import SwiftUI

/// A search over the team's tickets inside a sheet: a title, a number or a key finds any of them.
/// `filter` narrows it before anything is typed, the way the web's epic picker does (`isEpic=true`).
struct TicketSearchSheet<Leading: View>: View {
  let api: ChatAPI
  /// The query that stands in for text, as "isEpic=true&boardId=…"; may be empty.
  let filter: String
  let exclude: Set<String>
  /// Drawn over the results, before anything is typed: the way out of a choice.
  private let leading: Leading?
  let pick: (ChatValue) -> Void

  init(api: ChatAPI, filter: String, exclude: Set<String>, pick: @escaping (ChatValue) -> Void)
    where Leading == EmptyView {
    self.init(api: api, filter: filter, exclude: exclude, leading: { EmptyView() }, pick: pick)
  }

  init(
    api: ChatAPI, filter: String, exclude: Set<String>, @ViewBuilder leading: () -> Leading,
    pick: @escaping (ChatValue) -> Void
  ) {
    self.api = api
    self.filter = filter
    self.exclude = exclude
    self.leading = leading()
    self.pick = pick
  }

  @State private var text = ""
  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var retries = 0
  @State private var needsText = false

  private struct Search: Hashable {
    let text: String
    let retries: Int
  }

  private var searching: Bool { !text.trimmingCharacters(in: .whitespaces).isEmpty }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSearchField(text: $text, placeholder: projectsText("ticketPicker.search"))
        .nessiePageMargin()
      if !searching, Leading.self != EmptyView.self, let leading {
        NessieSection { leading }
      }
      if needsText {
        NessieEmptyState(projectsText("ticketPicker.typeToSearch"), icon: .search)
      } else {
        results
      }
    }
    .task(id: Search(text: text, retries: retries)) { await search() }
  }

  private var results: some View {
    NessieLoadState(phase, skeleton: .list, retry: { retries += 1 }) { found in
        let tickets = found.filter { !exclude.contains($0.id) }
        if tickets.isEmpty {
          NessieEmptyState(projectsText("taskDependencies.noMatches"), icon: .search)
        } else {
          NessieSection {
            ForEach(tickets, id: \.id) { ticket in
              NessieListRow(
                projectsTicketTitle(ticket),
                subtitle: projectsDetails(ticket["key"].text, projectsStatusLabel(ticket["status"].text),
                                         projectsTypeName(ticket["type"])),
                leading: projectsTicketMark(ticket["type"])
              ) { pick(ticket) }
            }
          }
        }
    }
  }

  private func search() async {
    // The search asks the server; a keystroke waits a moment for the next one.
    if searching {
      do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
    }
    var path = "/api/v1/tasks/search?limit=25"
    if !filter.isEmpty { path += "&" + filter }
    if let query = projectsTicketSearchText(text) { path += "&query=" + ClientsLink.segment(query) }
    // A search names text or a filter; with neither there is nothing to ask.
    needsText = filter.isEmpty && projectsTicketSearchText(text) == nil
    guard !needsText else { return }
    do {
      let found = try await api.get(path).items
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(found)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("ticketPicker.error"))
    }
  }
}
